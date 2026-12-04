//! The transcript file behind the frontend tap (src/integration.js): one JSON
//! event per line, appended as the session runs. The tap batches events and
//! hands each batch to `transcript_append`; Rust owns the file so no write
//! ever runs on the webview's thread. One writer task per path takes the
//! batches off a bounded queue, and everything queued while a write is in
//! progress goes out in the next one, so a burst of events costs few writes.
//! At 32 MB the file moves to `<path>.1` (one generation kept) and a new one
//! starts. Failures are logged, not reported per line: a lost transcript
//! line must never break the session (tauri/integration.md).

use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime};
use tokio::sync::mpsc;

const LIMIT: u64 = 32 * 1024 * 1024;
/// Batches a writer may have waiting. Past this, `transcript_append` waits
/// for the writer instead of letting the queue grow without bound.
const QUEUE: usize = 64;

#[derive(Default)]
pub struct Transcript {
    writers: Mutex<HashMap<String, mpsc::Sender<Vec<String>>>>,
}

fn rotated_path(path: &Path) -> PathBuf {
    let mut p = path.as_os_str().to_owned();
    p.push(".1");
    PathBuf::from(p)
}

/// The open file for one path and how large it is, kept between batches so
/// a batch costs one write and no reopen.
struct Appender {
    path: PathBuf,
    file: Option<File>,
    size: u64,
    /// The size past which the file rotates.
    limit: u64,
}

impl Appender {
    fn new(path: PathBuf) -> Self {
        Appender { path, file: None, size: 0, limit: LIMIT }
    }

    fn open(&mut self) -> std::io::Result<&mut File> {
        if self.file.is_none() {
            if let Some(dir) = self.path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let f = File::options().create(true).append(true).open(&self.path)?;
            self.size = f.metadata()?.len();
            self.file = Some(f);
        }
        Ok(self.file.as_mut().unwrap())
    }

    /// Moves the current file aside as `<path>.1`. The file is closed first:
    /// Windows refuses to rename a file this process holds open.
    fn rotate(&mut self) -> std::io::Result<()> {
        self.file = None;
        self.size = 0;
        std::fs::rename(&self.path, rotated_path(&self.path))
    }

    fn write(&mut self, lines: &[String]) -> std::io::Result<()> {
        let mut buf = Vec::with_capacity(lines.iter().map(|l| l.len() + 1).sum());
        for l in lines {
            buf.extend_from_slice(l.as_bytes());
            buf.push(b'\n');
        }
        self.open()?;
        if self.size > 0 && self.size + buf.len() as u64 > self.limit {
            // A rename can fail while another process holds the file (a tail
            // on Windows). Keeping the lines beats keeping the size limit:
            // the reopen below picks the file up again at its real size.
            if let Err(e) = self.rotate() {
                eprintln!("tauride: transcript {}: rotate: {e}", self.path.display());
            }
        }
        let f = self.open()?;
        f.write_all(&buf)?;
        self.size += buf.len() as u64;
        Ok(())
    }

    fn append(&mut self, lines: &[String]) {
        if let Err(e) = self.write(lines) {
            eprintln!("tauride: transcript {}: {e}", self.path.display());
            // A failed descriptor is not trusted again; the next batch reopens.
            self.file = None;
        }
    }
}

/// Serves one path: takes a batch, adds whatever else has queued up behind
/// it, and writes the lot in one go off the async runtime's threads.
async fn writer(path: PathBuf, mut rx: mpsc::Receiver<Vec<String>>) {
    let mut appender = Appender::new(path.clone());
    while let Some(mut batch) = rx.recv().await {
        while let Ok(more) = rx.try_recv() {
            batch.extend(more);
        }
        appender = match tauri::async_runtime::spawn_blocking(move || {
            appender.append(&batch);
            appender
        })
        .await
        {
            Ok(a) => a,
            Err(e) => {
                eprintln!("tauride: transcript {}: writer: {e}", path.display());
                Appender::new(path.clone())
            }
        };
    }
}

/// Appends the lines, each with a newline, to the file at `path`. Returns
/// once the batch is queued; the write happens on the path's writer task.
#[tauri::command]
pub async fn transcript_append<R: Runtime>(app: AppHandle<R>, path: String, lines: Vec<String>) {
    if lines.is_empty() {
        return;
    }
    let tx = {
        let transcript = app.state::<Transcript>();
        let mut writers = transcript.writers.lock().unwrap();
        writers
            .entry(path.clone())
            .or_insert_with(|| {
                let (tx, rx) = mpsc::channel(QUEUE);
                tauri::async_runtime::spawn(writer(PathBuf::from(&path), rx));
                tx
            })
            .clone()
    };
    if tx.send(lines).await.is_err() {
        eprintln!("tauride: transcript {path}: writer is gone");
    }
}

/// The file's size on disk and whether a rotated generation exists.
#[tauri::command]
pub async fn transcript_status(path: String) -> Value {
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        json!({ "size": size, "rotated": rotated_path(path).exists() })
    })
    .await
    .unwrap_or_else(|_| json!({ "size": 0, "rotated": false }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use std::time::Duration;
    use tauri::test::{mock_app, MockRuntime};

    fn lines(l: &[&str]) -> Vec<String> {
        l.iter().map(|s| s.to_string()).collect()
    }

    fn read(path: impl AsRef<Path>) -> String {
        std::fs::read_to_string(path).unwrap_or_default()
    }

    fn appender(path: &Path, limit: u64) -> Appender {
        let mut a = Appender::new(path.to_path_buf());
        a.limit = limit;
        a
    }

    #[test]
    fn rotated_path_appends_a_generation_suffix() {
        assert_eq!(rotated_path(Path::new("/x/main-1.jsonl")), PathBuf::from("/x/main-1.jsonl.1"));
    }

    #[test]
    fn appender_writes_each_line_with_a_newline_and_creates_the_directory() {
        let d = TempDir::new("tr-append");
        let path = d.path().join("a/b/t.jsonl");
        let mut a = Appender::new(path.clone());
        a.append(&lines(&["{\"n\":1}", "{\"n\":2}"]));
        a.append(&lines(&["{\"n\":3}"]));
        assert_eq!(read(&path), "{\"n\":1}\n{\"n\":2}\n{\"n\":3}\n");
        assert_eq!(a.size, read(&path).len() as u64);
        assert!(!rotated_path(&path).exists());
    }

    #[test]
    fn appender_rotates_to_one_generation_when_a_batch_would_pass_the_limit() {
        let d = TempDir::new("tr-rotate");
        let path = d.path().join("t.jsonl");
        let mut a = appender(&path, 20);
        a.append(&lines(&["aaaaaaaaa"])); // 10 bytes
        a.append(&lines(&["bbbbbbbbb"])); // 20: at the limit, not past it
        assert_eq!(read(&path), "aaaaaaaaa\nbbbbbbbbb\n");
        assert!(!rotated_path(&path).exists());
        a.append(&lines(&["ccccccccc"]));
        assert_eq!(read(rotated_path(&path)), "aaaaaaaaa\nbbbbbbbbb\n");
        assert_eq!(read(&path), "ccccccccc\n");
        // Only one generation is kept.
        a.append(&lines(&["ddddddddd"]));
        a.append(&lines(&["eeeeeeeee"]));
        assert_eq!(read(rotated_path(&path)), "ccccccccc\nddddddddd\n");
        assert_eq!(read(&path), "eeeeeeeee\n");
    }

    #[test]
    fn appender_counts_a_file_that_already_exists() {
        let d = TempDir::new("tr-existing");
        let path = d.path().join("t.jsonl");
        std::fs::write(&path, "0123456789\n").unwrap();
        let mut a = appender(&path, 15);
        a.append(&lines(&["abcdefgh"]));
        assert_eq!(read(rotated_path(&path)), "0123456789\n");
        assert_eq!(read(&path), "abcdefgh\n");
    }

    #[test]
    fn a_batch_larger_than_the_limit_goes_into_an_empty_file_whole() {
        let d = TempDir::new("tr-big");
        let path = d.path().join("t.jsonl");
        let mut a = appender(&path, 5);
        a.append(&lines(&["0123456789", "abcdefghij"]));
        assert_eq!(read(&path), "0123456789\nabcdefghij\n");
        assert!(!rotated_path(&path).exists());
    }

    #[test]
    fn a_rotation_that_fails_keeps_the_lines() {
        let d = TempDir::new("tr-norotate");
        let path = d.path().join("t.jsonl");
        // A non-empty directory where the rotated file belongs makes the rename fail.
        let blocked = rotated_path(&path);
        std::fs::create_dir_all(blocked.join("x")).unwrap();
        let mut a = appender(&path, 10);
        a.append(&lines(&["aaaaaaaaa"]));
        a.append(&lines(&["bbbbbbbbb"]));
        assert_eq!(read(&path), "aaaaaaaaa\nbbbbbbbbb\n");
        assert_eq!(a.size, 20);
    }

    #[test]
    fn a_failed_write_is_logged_and_the_next_batch_reopens() {
        let d = TempDir::new("tr-fail");
        // The parent "directory" is a file, so the file cannot be created.
        let parent = d.path().join("parent");
        std::fs::write(&parent, "x").unwrap();
        let path = parent.join("t.jsonl");
        let mut a = Appender::new(path.clone());
        a.append(&lines(&["lost"]));
        assert!(a.file.is_none());
        assert!(!path.exists());
        std::fs::remove_file(&parent).unwrap();
        a.append(&lines(&["kept"]));
        assert_eq!(read(&path), "kept\n");
    }

    /// The file at `path` once it holds `want` bytes.
    async fn wait_for_len(path: &Path, want: usize) -> String {
        tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                let s = read(path);
                if s.len() >= want {
                    return s;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{} never reached {want} bytes", path.display()))
    }

    fn app() -> tauri::App<MockRuntime> {
        let app = mock_app();
        app.manage(Transcript::default());
        app
    }

    #[tokio::test]
    async fn the_command_appends_batches_in_order_and_keeps_paths_apart() {
        let d = TempDir::new("tr-cmd");
        let app = app();
        let (one, two) = (d.join("one/t.jsonl"), d.join("two.jsonl"));
        for i in 0..50 {
            transcript_append(app.handle().clone(), one.clone(), vec![format!("{{\"i\":{i}}}")]).await;
        }
        transcript_append(app.handle().clone(), two.clone(), lines(&["x", "y"])).await;
        let want: String = (0..50).map(|i| format!("{{\"i\":{i}}}\n")).collect();
        assert_eq!(wait_for_len(Path::new(&one), want.len()).await, want);
        assert_eq!(wait_for_len(Path::new(&two), 4).await, "x\ny\n");
    }

    #[tokio::test]
    async fn an_empty_batch_writes_nothing_and_starts_no_writer() {
        let d = TempDir::new("tr-empty");
        let app = app();
        let path = d.join("t.jsonl");
        transcript_append(app.handle().clone(), path.clone(), vec![]).await;
        assert!(app.state::<Transcript>().writers.lock().unwrap().is_empty());
        assert!(!Path::new(&path).exists());
    }

    #[tokio::test]
    async fn a_path_that_cannot_be_written_does_not_stop_other_transcripts_or_its_own_recovery() {
        let d = TempDir::new("tr-bad");
        let app = app();
        let parent = d.join("parent");
        std::fs::write(&parent, "x").unwrap();
        let bad = format!("{parent}/t.jsonl");
        let good = d.join("good.jsonl");
        // Returns normally: the session is never told about a lost line.
        transcript_append(app.handle().clone(), bad.clone(), lines(&["lost"])).await;
        transcript_append(app.handle().clone(), good.clone(), lines(&["fine"])).await;
        assert_eq!(wait_for_len(Path::new(&good), 5).await, "fine\n");
        std::fs::remove_file(&parent).unwrap();
        transcript_append(app.handle().clone(), bad.clone(), lines(&["back"])).await;
        assert!(wait_for_len(Path::new(&bad), 5).await.ends_with("back\n"));
    }

    #[tokio::test]
    async fn status_reports_size_and_whether_a_rotated_generation_exists() {
        let d = TempDir::new("tr-status");
        let path = d.join("t.jsonl");
        assert_eq!(transcript_status(path.clone()).await, json!({ "size": 0, "rotated": false }));
        std::fs::write(&path, "12345").unwrap();
        assert_eq!(transcript_status(path.clone()).await, json!({ "size": 5, "rotated": false }));
        std::fs::write(rotated_path(Path::new(&path)), "old").unwrap();
        assert_eq!(transcript_status(path).await, json!({ "size": 5, "rotated": true }));
    }
}
