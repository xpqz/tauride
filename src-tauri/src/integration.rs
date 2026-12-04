//! The agent socket behind the frontend tap (src/integration.js): one Unix domain
//! socket per session window, `<userData>/agent/<label>.sock`, carrying
//! newline-delimited JSON frames. Rust only moves lines between the socket
//! and that window: each line read is a `ride-agent` event with the line as
//! its payload (`true` when a client connects, `null` when it goes), and
//! `agent_send` writes a line back. What a frame means is the tap's
//! business (tauri/integration.md).

#[cfg(unix)]
use serde_json::Value;
#[cfg(unix)]
use std::collections::HashMap;
#[cfg(unix)]
use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::sync::Mutex;
use tauri::{AppHandle, Runtime};
#[cfg(unix)]
use tauri::{Emitter, EventTarget, Manager};
#[cfg(unix)]
use tokio::sync::mpsc;

/// The connection a port currently serves. Its task ends when `tx` is
/// dropped, which is how closing the port closes the connection.
#[cfg(unix)]
struct Conn {
    tx: mpsc::UnboundedSender<String>,
    /// Distinguishes this connection from a later one in the same slot, so a
    /// task ending late does not clear its successor.
    n: u64,
}

#[cfg(unix)]
struct Port {
    path: PathBuf,
    accept: tauri::async_runtime::JoinHandle<()>,
    conn: Option<Conn>,
}

#[derive(Default)]
pub struct Agent {
    #[cfg(unix)]
    ports: Mutex<HashMap<String, Port>>,
}

#[cfg(unix)]
const BUSY: &[u8] = b"{\"err\":{\"code\":\"busy\",\"message\":\"another client is connected to this session\"}}\n";

#[cfg(unix)]
fn emit<R: Runtime>(app: &AppHandle<R>, label: &str, payload: Value) {
    let _ = app.emit_to(EventTarget::webview_window(label), "ride-agent", payload);
}

/// Serves one connection: lines in become events, lines from the channel go
/// out. Ends at EOF, on a write error, or when the port drops the sender.
#[cfg(unix)]
async fn serve<R: Runtime>(
    app: AppHandle<R>,
    label: String,
    stream: tokio::net::UnixStream,
    mut rx: mpsc::UnboundedReceiver<String>,
    n: u64,
) {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let (rd, mut wr) = stream.into_split();
    let mut lines = BufReader::new(rd).lines();
    loop {
        tokio::select! {
            l = lines.next_line() => match l {
                Ok(Some(line)) => emit(&app, &label, Value::String(line)),
                _ => break,
            },
            m = rx.recv() => match m {
                Some(line) => {
                    if wr.write_all(line.as_bytes()).await.is_err() {
                        break;
                    }
                }
                None => break,
            },
        }
    }
    let mine = {
        let agent = app.state::<Agent>();
        let mut ports = agent.ports.lock().unwrap();
        match ports.get_mut(&label) {
            Some(p) if p.conn.as_ref().is_some_and(|c| c.n == n) => {
                p.conn = None;
                true
            }
            _ => false,
        }
    };
    if mine {
        emit(&app, &label, Value::Null);
    }
}

/// Tells a connection that arrived while another is served that the port is
/// busy. A client writes its request as soon as it connects, which on a
/// Unix socket is before this side has accepted; dropping the stream right
/// after the frame would turn that write into EPIPE on the client, and a
/// Node client then closes without reading the frame. So the write half is
/// shut down and the client's bytes are drained until it closes (or a
/// second passes), which lets its request land and the refusal be read.
#[cfg(unix)]
async fn refuse(mut stream: tokio::net::UnixStream) {
    use tokio::io::AsyncWriteExt;
    if stream.write_all(BUSY).await.is_err() || stream.shutdown().await.is_err() {
        return;
    }
    let mut sink = tokio::io::sink();
    let drain = tokio::io::copy(&mut stream, &mut sink);
    let _ = tokio::time::timeout(std::time::Duration::from_secs(1), drain).await;
}

/// Accepts connections for one port. A connection arriving while another is
/// served is told so and dropped, so the tap never sees two clients.
#[cfg(unix)]
async fn accept_loop<R: Runtime>(app: AppHandle<R>, label: String, listener: tokio::net::UnixListener) {
    let mut n = 0u64;
    loop {
        let stream = match listener.accept().await {
            Ok((s, _)) => s,
            Err(e) => {
                eprintln!("tauride: agent socket {label}: accept: {e}");
                break;
            }
        };
        n += 1;
        let (tx, rx) = mpsc::unbounded_channel::<String>();
        let accepted = {
            let agent = app.state::<Agent>();
            let mut ports = agent.ports.lock().unwrap();
            match ports.get_mut(&label) {
                None => return,
                Some(p) if p.conn.is_some() => false,
                Some(p) => {
                    p.conn = Some(Conn { tx, n });
                    true
                }
            }
        };
        // Spawned so a client that never closes cannot hold up the accepts.
        if !accepted {
            tauri::async_runtime::spawn(refuse(stream));
            continue;
        }
        // The connect notice goes out before the connection's task can emit
        // its first line.
        emit(&app, &label, Value::Bool(true));
        tauri::async_runtime::spawn(serve(app.clone(), label.clone(), stream, rx, n));
    }
}

/// Opens the session window's socket and returns its path. Calling it again
/// for a label that already listens returns the same path.
#[cfg(unix)]
#[tauri::command]
pub async fn agent_listen<R: Runtime>(app: AppHandle<R>, label: String) -> Result<String, String> {
    listen_in(&app, &crate::user_data_dir().join("agent"), label)
}

/// `agent_listen` with the directory the socket file goes in.
#[cfg(unix)]
fn listen_in<R: Runtime>(app: &AppHandle<R>, dir: &Path, label: String) -> Result<String, String> {
    use std::os::unix::fs::PermissionsExt;
    let agent = app.state::<Agent>();
    let mut ports = agent.ports.lock().unwrap();
    if let Some(p) = ports.get(&label) {
        return Ok(p.path.to_string_lossy().into_owned());
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| format!("{}: {e}", dir.display()))?;
    let path = dir.join(format!("{label}.sock"));
    // A socket file left by a run that did not exit cleanly would refuse the bind.
    match std::fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("{}: {e}", path.display())),
        _ => {}
    }
    let listener = tokio::net::UnixListener::bind(&path).map_err(|e| format!("listen {}: {e}", path.display()))?;
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).map_err(|e| format!("{}: {e}", path.display()))?;
    let accept = tauri::async_runtime::spawn(accept_loop(app.clone(), label.clone(), listener));
    let shown = path.to_string_lossy().into_owned();
    ports.insert(label, Port { path, accept, conn: None });
    Ok(shown)
}

/// Closes the port and its connection and removes the socket file.
#[cfg(unix)]
#[tauri::command]
pub fn agent_close<R: Runtime>(app: AppHandle<R>, label: String) {
    let port = app.state::<Agent>().ports.lock().unwrap().remove(&label);
    if let Some(p) = port {
        p.accept.abort();
        let _ = std::fs::remove_file(&p.path);
    }
}

/// Writes one frame to the current connection.
#[cfg(unix)]
#[tauri::command]
pub fn agent_send<R: Runtime>(app: AppHandle<R>, label: String, line: String) -> Result<(), String> {
    let agent = app.state::<Agent>();
    let ports = agent.ports.lock().unwrap();
    let conn = ports.get(&label).and_then(|p| p.conn.as_ref()).ok_or_else(|| format!("no agent connected to {label}"))?;
    conn.tx.send(format!("{line}\n")).map_err(|_| format!("agent connection to {label} is closed"))
}

// Windows transport: no Unix domain sockets, so each session window listens on
// a loopback TCP port named in `<userData>/agent/<label>.port` as
// `127.0.0.1:<port> <token>`. Any local process can reach the port, so a
// connection counts only once its first frame is `{"auth": "<token>"}`; that
// frame is not passed on to the tap. Otherwise as on Unix: one connection per
// port, `ride-agent` events, `agent_send` and `agent_close`.

#[cfg(windows)]
struct TcpConn {
    tx: tokio::sync::mpsc::UnboundedSender<String>,
    /// As `Conn::n`: a task ending late does not clear its successor.
    n: u64,
}

#[cfg(windows)]
struct TcpPort {
    path: std::path::PathBuf,
    accept: tauri::async_runtime::JoinHandle<()>,
    conn: Option<TcpConn>,
}

#[cfg(windows)]
static TCP_PORTS: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, TcpPort>>> =
    std::sync::LazyLock::new(Default::default);

#[cfg(windows)]
const TCP_BUSY: &[u8] = b"{\"err\":{\"code\":\"busy\",\"message\":\"another client is connected to this session\"}}\n";
#[cfg(windows)]
const TCP_UNAUTHORIZED: &[u8] = b"{\"err\":{\"code\":\"unauthorized\",\"message\":\"the first frame must be {\\\"auth\\\": <token from the .port file>}\"}}\n";

#[cfg(windows)]
fn tcp_emit<R: Runtime>(app: &AppHandle<R>, label: &str, payload: serde_json::Value) {
    use tauri::Emitter;
    let _ = app.emit_to(tauri::EventTarget::webview_window(label), "ride-agent", payload);
}

#[cfg(windows)]
fn tcp_token() -> Result<String, String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|e| format!("agent token: {e}"))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// Whether `line` is `{"auth": token}`, compared without an early exit.
#[cfg(windows)]
fn tcp_auth_ok(line: &str, token: &str) -> bool {
    let v: serde_json::Value = match serde_json::from_str(line) {
        Ok(v) => v,
        Err(_) => return false,
    };
    let Some(given) = v.get("auth").and_then(serde_json::Value::as_str) else { return false };
    given.len() == token.len() && given.bytes().zip(token.bytes()).fold(0u8, |d, (a, b)| d | (a ^ b)) == 0
}

/// Sends a refusal and closes. Closing a Windows socket with unread input
/// resets the connection, which can discard the frame before the client reads
/// it; so the write half is shut down and the client's bytes are drained
/// until it closes (or a second passes).
#[cfg(windows)]
async fn tcp_refuse(
    mut rd: tokio::io::BufReader<tokio::net::tcp::OwnedReadHalf>,
    mut wr: tokio::net::tcp::OwnedWriteHalf,
    frame: &[u8],
) {
    use tokio::io::AsyncWriteExt;
    if wr.write_all(frame).await.is_err() || wr.shutdown().await.is_err() {
        return;
    }
    let mut sink = tokio::io::sink();
    let _ = tokio::time::timeout(std::time::Duration::from_secs(1), tokio::io::copy(&mut rd, &mut sink)).await;
}

/// One accepted connection: authenticate, take the port's slot, then move
/// lines both ways until either side ends.
#[cfg(windows)]
async fn tcp_serve<R: Runtime>(app: AppHandle<R>, label: String, stream: tokio::net::TcpStream, token: String, n: u64) {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let _ = stream.set_nodelay(true);
    let (rd, mut wr) = stream.into_split();
    let mut rd = BufReader::new(rd);
    let mut first = String::new();
    let authed = matches!(
        tokio::time::timeout(std::time::Duration::from_secs(10), rd.read_line(&mut first)).await,
        Ok(Ok(k)) if k > 0 && tcp_auth_ok(first.trim_end(), &token)
    );
    if !authed {
        tcp_refuse(rd, wr, TCP_UNAUTHORIZED).await;
        return;
    }
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let claimed = match TCP_PORTS.lock().unwrap().get_mut(&label) {
        None => return,
        Some(p) if p.conn.is_some() => false,
        Some(p) => {
            p.conn = Some(TcpConn { tx, n });
            true
        }
    };
    if !claimed {
        tcp_refuse(rd, wr, TCP_BUSY).await;
        return;
    }
    // The connect notice goes out before the first line can.
    tcp_emit(&app, &label, serde_json::Value::Bool(true));
    let mut lines = rd.lines();
    loop {
        tokio::select! {
            l = lines.next_line() => match l {
                Ok(Some(line)) => tcp_emit(&app, &label, serde_json::Value::String(line)),
                _ => break,
            },
            m = rx.recv() => match m {
                Some(line) => {
                    if wr.write_all(line.as_bytes()).await.is_err() {
                        break;
                    }
                }
                None => break,
            },
        }
    }
    let mine = match TCP_PORTS.lock().unwrap().get_mut(&label) {
        Some(p) if p.conn.as_ref().is_some_and(|c| c.n == n) => {
            p.conn = None;
            true
        }
        _ => false,
    };
    if mine {
        tcp_emit(&app, &label, serde_json::Value::Null);
    }
}

/// Accepts connections for one port; each is authenticated on its own task,
/// so a client that never sends a frame cannot hold up the others.
#[cfg(windows)]
async fn tcp_accept_loop<R: Runtime>(app: AppHandle<R>, label: String, listener: tokio::net::TcpListener, token: String) {
    let mut n = 0u64;
    loop {
        let stream = match listener.accept().await {
            Ok((s, _)) => s,
            Err(e) => {
                eprintln!("tauride: agent port {label}: accept: {e}");
                break;
            }
        };
        n += 1;
        tauri::async_runtime::spawn(tcp_serve(app.clone(), label.clone(), stream, token.clone(), n));
    }
}

/// Opens the session window's port and returns the path of its `.port` file.
/// Calling it again for a label that already listens returns the same path.
#[cfg(windows)]
#[tauri::command]
pub async fn agent_listen<R: Runtime>(app: AppHandle<R>, label: String) -> Result<String, String> {
    listen_in(app, &crate::user_data_dir().join("agent"), label).await
}

/// `agent_listen` with the directory the `.port` file goes in.
#[cfg(windows)]
async fn listen_in<R: Runtime>(app: AppHandle<R>, dir: &std::path::Path, label: String) -> Result<String, String> {
    if let Some(p) = TCP_PORTS.lock().unwrap().get(&label) {
        return Ok(p.path.to_string_lossy().into_owned());
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let path = dir.join(format!("{label}.port"));
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| format!("agent port: {e}"))?;
    let addr = listener.local_addr().map_err(|e| format!("agent port: {e}"))?;
    let token = tcp_token()?;
    let mut ports = TCP_PORTS.lock().unwrap();
    // A concurrent call for the same label got there first: keep its port and file.
    if let Some(p) = ports.get(&label) {
        return Ok(p.path.to_string_lossy().into_owned());
    }
    // Overwrites a file left by a run that did not exit cleanly.
    std::fs::write(&path, format!("{addr} {token}\n")).map_err(|e| format!("{}: {e}", path.display()))?;
    let accept = tauri::async_runtime::spawn(tcp_accept_loop(app, label.clone(), listener, token));
    let shown = path.to_string_lossy().into_owned();
    ports.insert(label, TcpPort { path, accept, conn: None });
    Ok(shown)
}

/// Closes the port and its connection and removes the `.port` file.
#[cfg(windows)]
#[tauri::command]
pub fn agent_close<R: Runtime>(_app: AppHandle<R>, label: String) {
    let port = TCP_PORTS.lock().unwrap().remove(&label);
    if let Some(p) = port {
        p.accept.abort();
        let _ = std::fs::remove_file(&p.path);
    }
}

/// Writes one frame to the current connection.
#[cfg(windows)]
#[tauri::command]
pub fn agent_send<R: Runtime>(_app: AppHandle<R>, label: String, line: String) -> Result<(), String> {
    let ports = TCP_PORTS.lock().unwrap();
    let conn = ports.get(&label).and_then(|p| p.conn.as_ref()).ok_or_else(|| format!("no agent connected to {label}"))?;
    conn.tx.send(format!("{line}\n")).map_err(|_| format!("agent connection to {label} is closed"))
}

#[cfg(not(any(unix, windows)))]
#[tauri::command]
#[allow(unused_variables)]
pub async fn agent_listen<R: Runtime>(app: AppHandle<R>, label: String) -> Result<String, String> {
    Err("not supported".into())
}

#[cfg(not(any(unix, windows)))]
#[tauri::command]
#[allow(unused_variables)]
pub fn agent_close<R: Runtime>(app: AppHandle<R>, label: String) {}

#[cfg(not(any(unix, windows)))]
#[tauri::command]
#[allow(unused_variables)]
pub fn agent_send<R: Runtime>(app: AppHandle<R>, label: String, line: String) -> Result<(), String> {
    Err("not supported".into())
}

/// Closes every port and removes its socket file. Called when the process
/// exits, where no session window is left to call `agent_close`, so a
/// socket file does not outlive the run that made it.
#[cfg(unix)]
pub fn cleanup_all<R: Runtime>(app: &AppHandle<R>) {
    let ports: Vec<Port> = app.state::<Agent>().ports.lock().unwrap().drain().map(|(_, p)| p).collect();
    for p in ports {
        p.accept.abort();
        let _ = std::fs::remove_file(&p.path);
    }
}

#[cfg(windows)]
pub fn cleanup_all<R: Runtime>(_app: &AppHandle<R>) {
    let ports: Vec<TcpPort> = TCP_PORTS.lock().unwrap().drain().map(|(_, p)| p).collect();
    for p in ports {
        p.accept.abort();
        let _ = std::fs::remove_file(&p.path);
    }
}

#[cfg(not(any(unix, windows)))]
pub fn cleanup_all<R: Runtime>(_app: &AppHandle<R>) {}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use std::time::Duration;
    use tauri::test::{mock_app, MockRuntime};
    use tauri::Listener;
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    use tokio::net::UnixStream;

    /// Upper bound for something that must happen; a test that waits this long has failed.
    const WAIT: Duration = Duration::from_secs(20);

    struct Harness {
        app: tauri::App<MockRuntime>,
        events: mpsc::UnboundedReceiver<(String, Value)>,
        dir: TempDir,
    }

    impl Harness {
        /// A harness whose session windows are `labels`; the events sent to
        /// any of them arrive on one channel, tagged with the window.
        fn new(labels: &[&str]) -> Harness {
            let app = mock_app();
            app.manage(Agent::default());
            let (tx, events) = mpsc::unbounded_channel();
            for label in labels {
                let w = tauri::WebviewWindowBuilder::new(&app, *label, tauri::WebviewUrl::default()).build().unwrap();
                let (tx, label) = (tx.clone(), label.to_string());
                w.listen("ride-agent", move |e| {
                    let _ = tx.send((label.clone(), serde_json::from_str::<Value>(e.payload()).unwrap()));
                });
            }
            Harness { app, events, dir: TempDir::short("agent") }
        }

        fn handle(&self) -> AppHandle<MockRuntime> {
            self.app.handle().clone()
        }

        fn agent_dir(&self) -> PathBuf {
            self.dir.path().join("agent")
        }

        fn listen(&self, label: &str) -> Result<String, String> {
            listen_in(&self.handle(), &self.agent_dir(), label.into())
        }

        async fn connect(&self, label: &str) -> UnixStream {
            UnixStream::connect(self.agent_dir().join(format!("{label}.sock"))).await.unwrap()
        }

        /// The next `ride-agent` event and the window it went to.
        async fn event_for(&mut self) -> (String, Value) {
            tokio::time::timeout(WAIT, self.events.recv())
                .await
                .expect("no ride-agent event")
                .expect("event channel closed")
        }

        /// The next `ride-agent` event.
        async fn event(&mut self) -> Value {
            self.event_for().await.1
        }

        fn send(&self, label: &str, line: &str) -> Result<(), String> {
            agent_send(self.handle(), label.into(), line.into())
        }

        fn has_connection(&self, label: &str) -> bool {
            self.app.state::<Agent>().ports.lock().unwrap().get(label).is_some_and(|p| p.conn.is_some())
        }
    }

    async fn read_line(stream: &mut BufReader<UnixStream>) -> String {
        let mut s = String::new();
        tokio::time::timeout(WAIT, stream.read_line(&mut s)).await.expect("no line").unwrap();
        s
    }

    /// Whether the peer has closed: a read returns end of file.
    async fn is_closed(stream: &mut UnixStream) -> bool {
        let mut b = [0u8; 1];
        matches!(tokio::time::timeout(WAIT, stream.read(&mut b)).await, Ok(Ok(0)))
    }

    #[tokio::test]
    async fn listen_creates_a_private_directory_and_socket_and_is_idempotent() {
        use std::os::unix::fs::PermissionsExt;
        let h = Harness::new(&["main"]);
        let path = h.listen("main").unwrap();
        assert_eq!(PathBuf::from(&path), h.agent_dir().join("main.sock"));
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&h.agent_dir()), 0o700);
        assert_eq!(mode(Path::new(&path)), 0o600);
        assert_eq!(h.listen("main").unwrap(), path);
        let other = h.listen("second").unwrap();
        assert_ne!(other, path);
        assert!(Path::new(&other).exists());
    }

    #[tokio::test]
    async fn listen_replaces_a_socket_file_left_by_an_earlier_run() {
        let mut h = Harness::new(&["main"]);
        std::fs::create_dir_all(h.agent_dir()).unwrap();
        let path = h.agent_dir().join("main.sock");
        drop(std::os::unix::net::UnixListener::bind(&path).unwrap()); // the file stays behind
        assert!(path.exists());
        h.listen("main").unwrap();
        h.connect("main").await;
        assert_eq!(h.event().await, Value::Bool(true));
    }

    #[tokio::test]
    async fn listen_reports_a_path_that_cannot_be_cleared_and_leaves_no_port() {
        let h = Harness::new(&["main"]);
        // A non-empty directory where the socket belongs cannot be removed as a file.
        std::fs::create_dir_all(h.agent_dir().join("main.sock/x")).unwrap();
        let err = h.listen("main").unwrap_err();
        assert!(err.contains("main.sock"), "{err}");
        assert!(h.app.state::<Agent>().ports.lock().unwrap().is_empty());
        assert!(h.send("main", "{}").is_err());
    }

    #[tokio::test]
    async fn a_client_is_announced_relayed_both_ways_and_announced_gone() {
        let mut h = Harness::new(&["main"]);
        h.listen("main").unwrap();
        let err = h.send("main", "{}").unwrap_err();
        assert!(err.contains("no agent connected"), "{err}");
        let mut c = h.connect("main").await;
        assert_eq!(h.event().await, Value::Bool(true));
        c.write_all(b"{\"id\":1}\n{\"id\":2}\n").await.unwrap();
        assert_eq!(h.event().await, Value::String("{\"id\":1}".into()));
        assert_eq!(h.event().await, Value::String("{\"id\":2}".into()));
        h.send("main", "{\"ok\":1}").unwrap();
        h.send("main", "{\"ok\":2}").unwrap();
        let mut c = BufReader::new(c);
        assert_eq!(read_line(&mut c).await, "{\"ok\":1}\n");
        assert_eq!(read_line(&mut c).await, "{\"ok\":2}\n");
        drop(c);
        assert_eq!(h.event().await, Value::Null);
        assert!(!h.has_connection("main"));
        assert!(h.send("main", "{}").is_err());
        // The slot is free again.
        let _c = h.connect("main").await;
        assert_eq!(h.event().await, Value::Bool(true));
    }

    #[tokio::test]
    async fn a_second_client_is_told_busy_and_the_first_is_undisturbed() {
        let mut h = Harness::new(&["main"]);
        h.listen("main").unwrap();
        let mut first = h.connect("main").await;
        assert_eq!(h.event().await, Value::Bool(true));
        let mut second = BufReader::new(h.connect("main").await);
        // Its request lands before the refusal is read, as a real client's does.
        second.get_mut().write_all(b"{\"id\":9}\n").await.unwrap();
        let frame: Value = serde_json::from_str(&read_line(&mut second).await).unwrap();
        assert_eq!(frame["err"]["code"], "busy");
        let mut rest = String::new();
        drop(second.get_mut().shutdown().await);
        second.read_line(&mut rest).await.unwrap();
        assert_eq!(rest, "", "the refused connection is closed");
        // Neither the refusal nor the second client's bytes reach the tap, and
        // the first connection still works and its end is still announced.
        first.write_all(b"{\"id\":1}\n").await.unwrap();
        assert_eq!(h.event().await, Value::String("{\"id\":1}".into()));
        h.send("main", "{\"to\":1}").unwrap();
        let mut first = BufReader::new(first);
        assert_eq!(read_line(&mut first).await, "{\"to\":1}\n");
        drop(first);
        assert_eq!(h.event().await, Value::Null);
    }

    #[tokio::test]
    async fn a_connection_that_ends_late_does_not_clear_its_successor() {
        let mut h = Harness::new(&["main"]);
        h.listen("main").unwrap();
        for round in 0..5 {
            let mut c = h.connect("main").await;
            assert_eq!(h.event().await, Value::Bool(true), "round {round}");
            c.write_all(b"x\n").await.unwrap();
            assert_eq!(h.event().await, Value::String("x".into()));
            drop(c);
            assert_eq!(h.event().await, Value::Null);
        }
        assert!(!h.has_connection("main"));
    }

    #[tokio::test]
    async fn frames_stay_with_their_own_window() {
        let mut h = Harness::new(&["a", "b"]);
        h.listen("a").unwrap();
        h.listen("b").unwrap();
        let mut ca = h.connect("a").await;
        let cb = h.connect("b").await;
        // Tauri queues an emit made while another is delivering and replays
        // it without its target, to every Rust listener. So a window can also
        // be sent the other window's notice; each must have been sent its own.
        let mut seen = std::collections::BTreeSet::new();
        while seen.len() < 2 {
            let (label, value) = h.event_for().await;
            assert_eq!(value, Value::Bool(true));
            seen.insert(label);
        }
        h.send("b", "{\"for\":\"b\"}").unwrap();
        let mut cb = BufReader::new(cb);
        assert_eq!(read_line(&mut cb).await, "{\"for\":\"b\"}\n");
        let mut buf = [0u8; 1];
        assert!(tokio::time::timeout(Duration::from_millis(100), ca.read(&mut buf)).await.is_err());
    }

    #[tokio::test]
    async fn close_ends_the_connection_removes_the_socket_and_refuses_new_clients() {
        let mut h = Harness::new(&["main"]);
        let path = h.listen("main").unwrap();
        let mut c = h.connect("main").await;
        assert_eq!(h.event().await, Value::Bool(true));
        agent_close(h.handle(), "main".into());
        assert!(is_closed(&mut c).await);
        assert!(!Path::new(&path).exists());
        assert!(UnixStream::connect(&path).await.is_err());
        assert!(h.send("main", "{}").is_err());
        // Closing again, or a label that never listened, is a no-op.
        agent_close(h.handle(), "main".into());
        agent_close(h.handle(), "never".into());
        // The label can listen again.
        assert_eq!(h.listen("main").unwrap(), path);
        h.connect("main").await;
    }

    #[tokio::test]
    async fn cleanup_all_closes_every_port_and_removes_every_socket() {
        let mut h = Harness::new(&["a", "b"]);
        let (a, b) = (h.listen("a").unwrap(), h.listen("b").unwrap());
        let mut c = h.connect("a").await;
        assert_eq!(h.event().await, Value::Bool(true));
        cleanup_all(&h.handle());
        assert!(is_closed(&mut c).await);
        assert!(!Path::new(&a).exists() && !Path::new(&b).exists());
        assert!(h.app.state::<Agent>().ports.lock().unwrap().is_empty());
        cleanup_all(&h.handle()); // nothing left: a no-op
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use std::path::Path;
    use crate::testutil::TempDir;
    use serde_json::Value;
    use std::time::Duration;
    use tauri::test::{mock_app, MockRuntime};
    use tauri::Listener;
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
    use tokio::net::TcpStream;

    const WAIT: Duration = Duration::from_secs(20);

    /// The ports are process-global (`TCP_PORTS`), and `cleanup_all` drains
    /// them, so the tests that open ports run one at a time.
    static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    #[test]
    fn auth_accepts_only_the_exact_token_in_an_auth_frame() {
        assert!(tcp_auth_ok("{\"auth\":\"abc\"}", "abc"));
        assert!(!tcp_auth_ok("{\"auth\":\"abd\"}", "abc"));
        assert!(!tcp_auth_ok("{\"auth\":\"ab\"}", "abc"));
        assert!(!tcp_auth_ok("{\"auth\":\"abcd\"}", "abc"));
        assert!(!tcp_auth_ok("{\"auth\":7}", "abc"));
        assert!(!tcp_auth_ok("{\"id\":1}", "abc"));
        assert!(!tcp_auth_ok("abc", "abc"));
        assert!(!tcp_auth_ok("", "abc"));
    }

    #[test]
    fn tokens_are_64_hex_digits_and_differ() {
        let (a, b) = (tcp_token().unwrap(), tcp_token().unwrap());
        assert_eq!(a.len(), 64);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    struct Harness {
        app: tauri::App<MockRuntime>,
        events: tokio::sync::mpsc::UnboundedReceiver<Value>,
        dir: TempDir,
        _serial: tokio::sync::MutexGuard<'static, ()>,
    }

    /// Closes every port when the test ends, also when it panics.
    impl Drop for Harness {
        fn drop(&mut self) {
            cleanup_all(self.app.handle());
        }
    }

    impl Harness {
        async fn new(label: &str) -> Harness {
            let serial = SERIAL.lock().await;
            let app = mock_app();
            let (tx, events) = tokio::sync::mpsc::unbounded_channel();
            let w = tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::default()).build().unwrap();
            w.listen("ride-agent", move |e| {
                let _ = tx.send(serde_json::from_str::<Value>(e.payload()).unwrap());
            });
            Harness { app, events, dir: TempDir::short("agent"), _serial: serial }
        }

        async fn listen(&self, label: &str) -> String {
            listen_in(self.app.handle().clone(), &self.dir.path().join("agent"), label.into()).await.unwrap()
        }

        async fn event(&mut self) -> Value {
            tokio::time::timeout(WAIT, self.events.recv()).await.expect("no ride-agent event").expect("closed")
        }
    }

    /// The address and token a `.port` file names.
    fn port_file(path: &str) -> (String, String) {
        let text = std::fs::read_to_string(path).unwrap();
        let (addr, token) = text.trim_end().split_once(' ').unwrap();
        (addr.to_string(), token.to_string())
    }

    async fn read_line(r: &mut BufReader<TcpStream>) -> String {
        let mut s = String::new();
        tokio::time::timeout(WAIT, r.read_line(&mut s)).await.expect("no line").unwrap();
        s
    }

    async fn connect_authed(addr: &str, token: &str) -> BufReader<TcpStream> {
        let mut c = TcpStream::connect(addr).await.unwrap();
        c.write_all(format!("{{\"auth\":\"{token}\"}}\n").as_bytes()).await.unwrap();
        BufReader::new(c)
    }

    #[tokio::test]
    async fn the_port_file_names_a_loopback_address_and_a_token_and_listen_is_idempotent() {
        let h = Harness::new("wmain").await;
        let path = h.listen("wmain").await;
        let (addr, token) = port_file(&path);
        assert!(addr.starts_with("127.0.0.1:"), "{addr}");
        assert_eq!(token.len(), 64);
        assert_eq!(h.listen("wmain").await, path);
        assert_eq!(port_file(&path), (addr, token));
        agent_close(h.app.handle().clone(), "wmain".into());
    }

    #[tokio::test]
    async fn a_client_without_the_token_is_refused_and_never_reaches_the_tap() {
        let mut h = Harness::new("wauth").await;
        let path = h.listen("wauth").await;
        let (addr, token) = port_file(&path);
        let mut bad = BufReader::new(TcpStream::connect(&addr).await.unwrap());
        bad.get_mut().write_all(b"{\"auth\":\"wrong\"}\n").await.unwrap();
        let frame: Value = serde_json::from_str(&read_line(&mut bad).await).unwrap();
        assert_eq!(frame["err"]["code"], "unauthorized");
        // The slot is still free for a client that has the token, and the
        // auth frame itself is not passed on.
        let mut good = connect_authed(&addr, &token).await;
        assert_eq!(h.event().await, Value::Bool(true));
        good.get_mut().write_all(b"{\"id\":1}\n").await.unwrap();
        assert_eq!(h.event().await, Value::String("{\"id\":1}".into()));
        agent_send(h.app.handle().clone(), "wauth".into(), "{\"ok\":1}".into()).unwrap();
        assert_eq!(read_line(&mut good).await, "{\"ok\":1}\n");
        agent_close(h.app.handle().clone(), "wauth".into());
    }

    #[tokio::test]
    async fn a_second_authenticated_client_is_told_busy_and_close_removes_the_file() {
        let mut h = Harness::new("wbusy").await;
        let path = h.listen("wbusy").await;
        let (addr, token) = port_file(&path);
        let mut first = connect_authed(&addr, &token).await;
        assert_eq!(h.event().await, Value::Bool(true));
        let mut second = connect_authed(&addr, &token).await;
        let frame: Value = serde_json::from_str(&read_line(&mut second).await).unwrap();
        assert_eq!(frame["err"]["code"], "busy");
        agent_close(h.app.handle().clone(), "wbusy".into());
        assert!(!Path::new(&path).exists());
        let mut b = [0u8; 1];
        assert!(matches!(tokio::time::timeout(WAIT, first.read(&mut b)).await, Ok(Ok(0)) | Ok(Err(_))));
        assert!(agent_send(h.app.handle().clone(), "wbusy".into(), "{}".into()).is_err());
    }

    #[tokio::test]
    async fn cleanup_all_removes_every_port_file() {
        let h = Harness::new("wclean").await;
        let (a, b) = (h.listen("wclean").await, h.listen("wclean2").await);
        cleanup_all(h.app.handle());
        assert!(!Path::new(&a).exists() && !Path::new(&b).exists());
    }
}
