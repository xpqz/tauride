//! Child processes behind the shim's `child_process.spawn`, used to start a
//! local interpreter (RIDE_INIT=CONNECT:host:port) and to relaunch RIDE.
//! Events go out as `ride-proc` ({id, event, ...}) keyed by the id the
//! webview chose.

use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime};

struct Spawned {
    pid: u32,
    /// The process group a detached spawn leads; its members include what the
    /// spawned process starts, such as the interpreter a wrapper script runs.
    #[cfg_attr(not(unix), allow(dead_code))]
    group: Option<i32>,
    /// The stdin RIDE keeps open as a pipe.
    _stdin: Option<tokio::process::ChildStdin>,
}

#[derive(Default)]
pub struct Procs {
    /// Spawned processes by webview id, until the process itself exits.
    running: Mutex<HashMap<String, Spawned>>,
    /// Process groups of detached spawns by group id, each with the
    /// supervisor that leads it. A group stays here until no member but its
    /// supervisor is left: a member can outlive the spawned process, and must
    /// still end when Tauride does. Only groups Tauride created are here, so
    /// an interpreter it merely connected to is never signalled.
    #[cfg(unix)]
    groups: Mutex<HashMap<i32, Supervisor>>,
    /// Sessions whose window has closed (`end_orphans_of`).
    #[cfg(unix)]
    closed: Mutex<std::collections::HashSet<u32>>,
    /// Where the ui-tests build keeps the spawned pids and groups, for a test
    /// harness that cannot ask the page.
    #[cfg(feature = "ui-tests")]
    record: Option<std::path::PathBuf>,
    /// Held from before the table is read until the record file is replaced,
    /// so that the file written last describes the latest table.
    #[cfg(feature = "ui-tests")]
    publish: Mutex<()>,
}

/// Leads the process group of one detached spawn and ends the group with
/// SIGKILL once Tauride has ended, however it ends.
///
/// The supervisor is a shell reading a pipe whose write end only Tauride
/// holds. End of input means Tauride has gone, and `kill -KILL 0` then ends
/// the shell's own process group: the signal names no number, so it cannot
/// reach a group Tauride did not create. A newline lets the shell exit
/// without a signal once the group has no other member.
///
/// The supervisor starts before the spawned process, which joins its group
/// before it runs: Tauride never runs a detached program that is not
/// watched. While the supervisor lives, or is a zombie Tauride has not
/// reaped, no new process or group can be given its pid, so the group id
/// stays Tauride's.
///
/// The shell starts with SIGHUP, SIGINT and SIGTERM ignored, which a shell
/// cannot undo, so a signal to Tauride's group or terminal, or a SIGTERM to
/// the spawn's group, does not end it.
#[cfg(unix)]
struct Supervisor {
    child: std::process::Child,
    /// The session whose window asked for the spawn, when the id names one.
    session: Option<u32>,
}

#[cfg(unix)]
const SUPERVISOR: &str = "read -r _ || kill -KILL 0";

/// Serialises the spawns that create a supervisor's pipe, and shutdown
/// against them. On macOS std sets close-on-exec on a new pipe only after
/// creating it; a spawn on another thread in between would hand the write end
/// to a long-lived program. Taken before either table's lock.
#[cfg(unix)]
static LAUNCH: Mutex<()> = Mutex::new(());

/// Why a detached spawn did not start.
#[cfg(unix)]
enum LaunchError {
    /// The supervisor could not be started or ended before the program ran.
    Supervisor(std::io::Error),
    /// The program itself could not be started.
    Spawn(std::io::Error),
}

#[cfg(unix)]
impl Supervisor {
    fn start() -> std::io::Result<Supervisor> {
        use std::os::unix::process::CommandExt;
        let mut cmd = std::process::Command::new("/bin/sh");
        cmd.args(["-c", SUPERVISOR, "tauride-supervisor"])
            .current_dir("/")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0);
        // Only async-signal-safe calls run between fork and exec.
        unsafe {
            cmd.pre_exec(|| {
                for sig in [libc::SIGHUP, libc::SIGINT, libc::SIGTERM] {
                    if libc::signal(sig, libc::SIG_IGN) == libc::SIG_ERR {
                        return Err(std::io::Error::last_os_error());
                    }
                }
                Ok(())
            });
        }
        Ok(Supervisor { child: cmd.spawn()?, session: None })
    }

    /// The id of the group the supervisor leads.
    fn group(&self) -> i32 {
        self.child.id() as i32
    }

    fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Lets the supervisor exit without signalling its group, and reaps it.
    fn release(mut self) {
        use std::io::Write;
        if let Some(mut stdin) = self.child.stdin.take() {
            // A supervisor that has already ended (by SIGKILL to its group)
            // fails the write, and is reaped all the same.
            let _ = stdin.write_all(b"\n");
        }
        std::thread::spawn(move || self.child.wait());
    }
}

/// `pid` and every process descended from it, found by parent.
#[cfg(unix)]
fn tree(pid: u32, out: &mut Vec<i32>) {
    out.push(pid as i32);
    let children = std::process::Command::new("pgrep").args(["-P", &pid.to_string()]).output();
    for c in children.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default().split_whitespace() {
        if let Ok(c) = c.parse() {
            tree(c, out);
        }
    }
}

/// Whether process group `group` has a member other than its leader, or
/// `None` if that cannot be told.
#[cfg(unix)]
async fn has_members(group: i32) -> Option<bool> {
    let out = tokio::process::Command::new("pgrep").args(["-g", &group.to_string()]).output().await.ok()?;
    // pgrep exits with 1 when nothing matches, and above 1 on an error.
    if out.status.code().is_none_or(|c| c > 1) {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    Some(text.split_whitespace().filter_map(|p| p.parse::<i32>().ok()).any(|p| p != group))
}

impl Procs {
    /// The app's process table; the ui-tests build records it in the file
    /// named by TAURI_UI_TEST_SPAWNED.
    pub fn new() -> Procs {
        Procs {
            #[cfg(feature = "ui-tests")]
            record: std::env::var_os("TAURI_UI_TEST_SPAWNED").map(Into::into),
            ..Procs::default()
        }
    }

    /// Writes the running spawned pids and the tracked groups to the record
    /// file, replacing it whole so that a reader never sees part of it. The
    /// caller holds neither table's lock.
    #[cfg(feature = "ui-tests")]
    fn record(&self) {
        let Some(path) = &self.record else { return };
        let _publishing = self.publish.lock().unwrap();
        let pids: Vec<u32> = self.running.lock().unwrap().values().map(|s| s.pid).collect();
        #[cfg(unix)]
        let groups: Vec<i32> = self.groups.lock().unwrap().keys().copied().collect();
        #[cfg(not(unix))]
        let groups: Vec<i32> = Vec::new();
        let partial = path.with_extension("partial");
        let body = json!({ "pids": pids, "groups": groups }).to_string();
        if let Err(e) = std::fs::write(&partial, body).and_then(|_| std::fs::rename(&partial, path)) {
            eprintln!("tauride: cannot record spawned processes in {}: {e}", path.display());
        }
    }

    #[cfg(not(feature = "ui-tests"))]
    fn record(&self) {}

    /// Every running spawned process and what it started. Windows reports the
    /// spawned PIDs alone, as `taskkill /T` covers their descendants.
    #[cfg(feature = "ui-tests")]
    pub fn spawned_pids(&self) -> Vec<u32> {
        // The lock is not held while `tree` runs pgrep.
        let top: Vec<u32> = self.running.lock().unwrap().values().map(|spawned| spawned.pid).collect();
        #[cfg(unix)]
        {
            let mut all = Vec::new();
            for pid in top {
                tree(pid, &mut all);
            }
            all.into_iter().map(|p| p as u32).collect()
        }
        #[cfg(not(unix))]
        top
    }

    fn insert(&self, id: &str, pid: u32, group: Option<i32>, stdin: Option<tokio::process::ChildStdin>) {
        self.running.lock().unwrap().insert(id.into(), Spawned { pid, group, _stdin: stdin });
        self.record();
    }

    fn remove(&self, id: &str) {
        self.running.lock().unwrap().remove(id);
        self.record();
    }

    /// Starts a supervisor, tracks its group for `session`, and only then
    /// calls `spawn` with the group id; `spawn` must start its process in that
    /// group. If the supervisor cannot be started nothing is spawned, and if
    /// it has ended by the time the process is running, the group is killed.
    #[cfg(unix)]
    fn launch<T>(&self, session: Option<u32>, spawn: impl FnOnce(i32) -> std::io::Result<T>) -> Result<(T, i32), LaunchError> {
        let _launching = LAUNCH.lock().unwrap_or_else(|e| e.into_inner());
        let mut supervisor = Supervisor::start().map_err(LaunchError::Supervisor)?;
        supervisor.session = session;
        let group = supervisor.group();
        self.groups.lock().unwrap().insert(group, supervisor);
        self.record();
        let spawned = match spawn(group) {
            Ok(spawned) => spawned,
            Err(e) => {
                self.forget_group(group);
                return Err(LaunchError::Spawn(e));
            }
        };
        let watched = self.groups.lock().unwrap().get_mut(&group).is_some_and(Supervisor::running);
        if !watched {
            // The spawned process is a member, so the group id is still this group's.
            unsafe { libc::kill(-group, libc::SIGKILL) };
            self.forget_group(group);
            return Err(LaunchError::Supervisor(std::io::Error::other("the supervisor ended before the process ran")));
        }
        Ok((spawned, group))
    }

    /// Forgets a group and releases its supervisor.
    #[cfg(unix)]
    fn forget_group(&self, group: i32) {
        let supervisor = self.groups.lock().unwrap().remove(&group);
        if let Some(supervisor) = supervisor {
            supervisor.release();
        }
        self.record();
    }

    #[cfg(all(test, unix))]
    fn tracked_groups(&self) -> Vec<i32> {
        self.groups.lock().unwrap().keys().copied().collect()
    }

    /// Signals a detached spawn's whole group, otherwise the process alone.
    #[cfg(unix)]
    fn signal(&self, id: &str, sig: i32) -> Result<(), String> {
        let target = self
            .running
            .lock()
            .unwrap()
            .get(id)
            .map(|s| s.group.map_or(s.pid as i32, |g| -g))
            .ok_or_else(|| format!("process {id} is not running"))?;
        if unsafe { libc::kill(target, sig) } != 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }

    /// A session window has closed: kills the groups that session spawned
    /// whose spawned process has exited, and records the session so that a
    /// spawn of it that exits later has its group killed then (`exited`).
    /// Such a group's members, such as an interpreter whose launcher was
    /// killed, were reachable only through that session, which sends no Exit
    /// once its connection has died. A group whose spawned process still runs
    /// is left to end through its session's Exit, which can still be in
    /// progress. The session is recorded before the table of running spawns
    /// is read, and `exited` removes a spawn before it reads the record, so
    /// whichever of the two comes second kills the group. The launch lock
    /// keeps out a launch whose group is tracked but whose spawn is not yet
    /// in the table: `launch` enters the spawn before letting the lock go.
    #[cfg(unix)]
    pub fn end_orphans_of(&self, session: u32) {
        let _launching = LAUNCH.lock().unwrap_or_else(|e| e.into_inner());
        self.closed.lock().unwrap().insert(session);
        let live: Vec<i32> = self.running.lock().unwrap().values().filter_map(|s| s.group).collect();
        let groups = self.groups.lock().unwrap();
        for (&group, _) in groups.iter().filter(|(g, s)| s.session == Some(session) && !live.contains(g)) {
            // Signalled while the table holds its supervisor, which keeps the id this group's.
            unsafe { libc::kill(-group, libc::SIGKILL) };
        }
    }

    /// A spawn has exited: removes it, and if its session has closed, kills
    /// its group (see `end_orphans_of`).
    #[cfg(unix)]
    fn exited(&self, id: &str, session: Option<u32>, group: Option<i32>) {
        self.remove(id);
        let (Some(session), Some(group)) = (session, group) else { return };
        if !self.closed.lock().unwrap().contains(&session) {
            return;
        }
        let groups = self.groups.lock().unwrap();
        if groups.contains_key(&group) {
            // Signalled while the table holds its supervisor, which keeps the id this group's.
            unsafe { libc::kill(-group, libc::SIGKILL) };
        }
    }

    /// Waits until a group has no member but its supervisor, then forgets it.
    /// Nothing can join an empty group, as only members fork into it. While
    /// membership cannot be told the group stays tracked, which is safe as
    /// its supervisor keeps the id reserved.
    #[cfg(unix)]
    async fn release_group(&self, group: i32) {
        while has_members(group).await != Some(false) {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
        self.forget_group(group);
    }

    /// App exit: end every process RIDE spawned, with what its wrapper script
    /// started, so none outlives Tauride, as Electron's children did not.
    /// Process trees are collected before any of it is signalled, as a child
    /// whose parent has gone can no longer be found by parent; tracked groups
    /// also reach members whose leader has already exited. Dyalog serving RIDE
    /// ignores SIGTERM (and SIGHUP and SIGINT), so whatever is left after a
    /// moment gets SIGKILL: with the app gone nothing can reach it. The groups
    /// are taken out of the table with their supervisors first, so that
    /// `release_group` cannot reap a supervisor, and free its group id, while
    /// the group is still to be signalled. A supervisor ignores SIGTERM, so
    /// the wait covers the process trees; every group gets SIGKILL after it,
    /// and only then are the supervisors reaped. The launch lock is held
    /// throughout, so a launch in progress has joined its group and checked
    /// its supervisor before the table is drained, and none starts after.
    #[cfg(unix)]
    fn reap(&self) {
        let _launching = LAUNCH.lock().unwrap_or_else(|e| e.into_inner());
        let mut pids = Vec::new();
        for spawned in self.running.lock().unwrap().values() {
            tree(spawned.pid, &mut pids);
        }
        let supervisors: Vec<(i32, Supervisor)> = self.groups.lock().unwrap().drain().collect();
        if pids.is_empty() && supervisors.is_empty() {
            return;
        }
        let groups: Vec<i32> = supervisors.iter().map(|(g, _)| -g).collect();
        for &p in pids.iter().chain(&groups) {
            unsafe { libc::kill(p, libc::SIGTERM) };
        }
        let alive = |p: i32| unsafe { libc::kill(p, 0) } == 0;
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(500);
        while std::time::Instant::now() < deadline && pids.iter().any(|&p| alive(p)) {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        for p in pids.iter().copied().filter(|&p| alive(p)).chain(groups) {
            unsafe { libc::kill(p, libc::SIGKILL) };
        }
        // Each supervisor was in a group that has just had SIGKILL.
        for (_, mut supervisor) in supervisors {
            let _ = supervisor.child.wait();
        }
        self.record();
    }
}

#[cfg(unix)]
pub fn kill_all<R: Runtime>(app: &AppHandle<R>) {
    app.state::<Procs>().reap();
}

#[cfg(all(windows, feature = "ui-tests"))]
pub fn kill_all<R: Runtime>(app: &AppHandle<R>) {
    for Spawned { pid, .. } in app.state::<Procs>().running.lock().unwrap().values() {
        match std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .output()
        {
            Ok(output) if output.status.success() => {}
            Ok(output) => eprintln!("tauride: cannot end test interpreter {pid}: {} {}",
                output.status, String::from_utf8_lossy(&output.stderr)),
            Err(e) => eprintln!("tauride: cannot end test interpreter {pid}: {e}"),
        }
    }
}

#[cfg(all(not(unix), not(all(windows, feature = "ui-tests"))))]
pub fn kill_all<R: Runtime>(_app: &AppHandle<R>) {}

/// On Windows, every spawned process is put in one job object that ends its
/// members when the job's last handle closes. Tauride holds that handle for
/// its whole life and never lets a child inherit it, so whichever way
/// Tauride ends, including a crash or being killed, its interpreters and
/// what they started end with it. Processes a member starts join the job.
#[cfg(windows)]
mod job {
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    struct Job(HANDLE);
    // The handle is only passed to thread-safe Win32 calls.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    static JOB: OnceLock<Option<Job>> = OnceLock::new();

    pub(super) fn handle() -> Option<HANDLE> {
        JOB.get_or_init(|| unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                eprintln!("tauride: cannot create a job object: {}", std::io::Error::last_os_error());
                return None;
            }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let size = std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
            if SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(), size) == 0 {
                eprintln!("tauride: cannot configure the job object: {}", std::io::Error::last_os_error());
                CloseHandle(job);
                return None;
            }
            Some(Job(job))
        })
        .as_ref()
        .map(|j| j.0)
    }

    /// Puts the process behind `process` in the job. A failure is logged and
    /// the process keeps running outside it.
    pub(super) fn adopt(process: HANDLE, pid: u32) {
        let Some(job) = handle() else { return };
        if unsafe { AssignProcessToJobObject(job, process) } == 0 {
            eprintln!("tauride: cannot add process {pid} to the job object: {}", std::io::Error::last_os_error());
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnOpts {
    cwd: Option<String>,
    /// The complete environment, as Node's `env` option replaces it.
    env: Option<HashMap<String, String>>,
    /// stdin, stdout, stderr: "pipe", "ignore" or "inherit".
    stdio: Option<Vec<String>>,
    #[cfg_attr(not(unix), allow(dead_code))]
    detached: Option<bool>,
}

fn stdio(kind: Option<&String>) -> Stdio {
    match kind.map(String::as_str) {
        Some("pipe") => Stdio::piped(),
        Some("inherit") => Stdio::inherit(),
        _ => Stdio::null(),
    }
}

fn spawn_err(e: &std::io::Error, exe: &str) -> serde_json::Value {
    let code = match e.kind() {
        std::io::ErrorKind::NotFound => "ENOENT",
        // Windows reports a working directory that does not exist as
        // ERROR_DIRECTORY; Node reports ENOENT.
        std::io::ErrorKind::NotADirectory if cfg!(windows) => "ENOENT",
        std::io::ErrorKind::PermissionDenied => "EACCES",
        _ => "EIO",
    };
    json!({ "code": code, "message": format!("spawn {exe} {code}: {e}") })
}

#[tauri::command]
pub async fn proc_spawn<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    exe: String,
    args: Vec<String>,
    opts: SpawnOpts,
) -> Result<u32, serde_json::Value> {
    let mut cmd = tokio::process::Command::new(&exe);
    cmd.args(&args);
    if let Some(cwd) = opts.cwd.as_deref().filter(|c| !c.is_empty()) {
        cmd.current_dir(cwd);
    }
    if let Some(env) = &opts.env {
        cmd.env_clear().envs(env);
    }
    let io = opts.stdio.unwrap_or_default();
    cmd.stdin(stdio(io.first())).stdout(stdio(io.get(1))).stderr(stdio(io.get(2)));
    // A detached spawn runs in a new process group led by its supervisor.
    // The webview's id starts with the label of the window that spawned it.
    #[cfg_attr(not(unix), allow(unused_variables))]
    let session = id.split_once(':').map(|(label, _)| crate::win::session_of(crate::win::id_of(label)));
    // A detached spawn runs in a new process group led by its supervisor, and
    // is entered in the table before the launch lock is let go.
    #[cfg(unix)]
    let (mut child, group) = if opts.detached.unwrap_or(false) {
        let procs = app.state::<Procs>();
        let launched = procs.launch(session, |group| {
            cmd.process_group(group);
            let mut child = cmd.spawn()?;
            procs.insert(&id, child.id().unwrap_or(0), Some(group), child.stdin.take());
            Ok(child)
        });
        match launched {
            Ok((child, group)) => (child, Some(group)),
            Err(LaunchError::Spawn(e)) => return Err(spawn_err(&e, &exe)),
            Err(LaunchError::Supervisor(e)) => {
                procs.remove(&id);
                return Err(json!({ "code": "EIO", "message": format!("spawn {exe} EIO: cannot start its process-group supervisor: {e}") }))
            }
        }
    } else {
        let mut child = cmd.spawn().map_err(|e| spawn_err(&e, &exe))?;
        app.state::<Procs>().insert(&id, child.id().unwrap_or(0), None, child.stdin.take());
        (child, None)
    };
    #[cfg(not(unix))]
    let (mut child, group) = {
        let mut child = cmd.spawn().map_err(|e| spawn_err(&e, &exe))?;
        let pid = child.id().unwrap_or(0);
        #[cfg(windows)]
        if let Some(process) = child.raw_handle() {
            job::adopt(process as _, pid);
        }
        app.state::<Procs>().insert(&id, pid, None, child.stdin.take());
        (child, None::<i32>)
    };
    let pid = child.id().unwrap_or(0);

    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        let status = child.wait().await;
        #[cfg(unix)]
        app2.state::<Procs>().exited(&id, session, group);
        #[cfg(not(unix))]
        app2.state::<Procs>().remove(&id);
        #[cfg(unix)]
        if let Some(group) = group {
            let app3 = app2.clone();
            tauri::async_runtime::spawn(async move { app3.state::<Procs>().release_group(group).await });
        }
        let (code, signal) = match status {
            Ok(s) => {
                #[cfg(unix)]
                let sig = std::os::unix::process::ExitStatusExt::signal(&s).map(signal_name);
                #[cfg(not(unix))]
                let sig: Option<&str> = None;
                (s.code(), sig)
            }
            Err(_) => (None, None),
        };
        let _ = app2.emit("ride-proc", json!({ "id": id, "event": "exit", "code": code, "signal": signal }));
    });
    Ok(pid)
}

#[cfg(unix)]
fn signal_name(n: i32) -> &'static str {
    match n {
        libc::SIGTERM => "SIGTERM",
        libc::SIGKILL => "SIGKILL",
        libc::SIGINT => "SIGINT",
        libc::SIGHUP => "SIGHUP",
        libc::SIGSEGV => "SIGSEGV",
        libc::SIGABRT => "SIGABRT",
        _ => "SIGUNKNOWN",
    }
}

/// kill(signal): SIGTERM by default, as in Node. Unlike Node, a detached
/// spawn's whole process group is signalled, so the interpreter a wrapper
/// script started ends with the wrapper.
#[tauri::command]
pub fn proc_kill<R: Runtime>(app: AppHandle<R>, id: String, signal: Option<String>) -> Result<(), String> {
    #[cfg(unix)]
    {
        let sig = match signal.as_deref() {
            Some("SIGKILL") => libc::SIGKILL,
            Some("SIGINT") => libc::SIGINT,
            Some("SIGHUP") => libc::SIGHUP,
            _ => libc::SIGTERM,
        };
        app.state::<Procs>().signal(&id, sig)
    }
    #[cfg(not(unix))]
    let pid = app
        .state::<Procs>()
        .running
        .lock()
        .unwrap()
        .get(&id)
        .map(|s| s.pid)
        .ok_or_else(|| format!("process {id} is not running"))?;
    // As in Node, any signal terminates the process outright.
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
        let _ = signal;
        let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if h.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let ok = TerminateProcess(h, 1);
        let err = std::io::Error::last_os_error();
        CloseHandle(h);
        if ok == 0 {
            return Err(err.to_string());
        }
        Ok(())
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = (pid, signal);
        Err("kill is not supported on this platform".into())
    }
}

/// child_process.execSync, for the ridesync:// scheme: run `cmd` through the
/// shell as Node does, and answer its stdout. Ride uses it on Windows to find
/// installed interpreters (`reg query`).
pub fn exec_sync(a: &serde_json::Value) -> crate::sync::Result {
    use std::io::Read;
    use std::time::{Duration, Instant};
    let cmd = a.get("cmd").and_then(serde_json::Value::as_str).ok_or_else(|| crate::sync::err("EINVAL", "missing cmd"))?;
    #[cfg(windows)]
    let mut c = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut c = std::process::Command::new("cmd.exe");
        c.raw_arg(format!("/d /s /c \"{cmd}\"")).creation_flags(CREATE_NO_WINDOW);
        c
    };
    #[cfg(not(windows))]
    let mut c = {
        let mut c = std::process::Command::new("/bin/sh");
        c.arg("-c").arg(cmd);
        c
    };
    if let Some(cwd) = a.get("cwd").and_then(serde_json::Value::as_str).filter(|c| !c.is_empty()) {
        c.current_dir(cwd);
    }
    let mut child = c
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| spawn_err(&e, cmd))?;
    // Drain the pipes on their own threads, so a chatty command cannot block.
    let drain = |r: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut r) = r {
                let _ = r.read_to_end(&mut buf);
            }
            String::from_utf8_lossy(&buf).into_owned()
        })
    };
    let out = drain(child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>));
    let err = drain(child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>));
    let timeout = a.get("timeout").and_then(serde_json::Value::as_u64).filter(|&t| t > 0).map(Duration::from_millis);
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if timeout.is_some_and(|t| start.elapsed() >= t) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(crate::sync::err("ETIMEDOUT", format!("spawnSync {cmd} ETIMEDOUT")));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Err(e) => return Err(crate::sync::err("EIO", e.to_string())),
        }
    };
    let (stdout, stderr) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if !status.success() {
        let mut e = crate::sync::err("ECMDFAIL", format!("Command failed: {cmd}\n{stderr}"));
        e["status"] = json!(status.code());
        e["stdout"] = json!(stdout);
        e["stderr"] = json!(stderr);
        return Err(e);
    }
    Ok(json!(stdout))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::os::unix::process::CommandExt;
    use std::time::{Duration, Instant};

    fn alive(pid: i32) -> bool {
        unsafe { libc::kill(pid, 0) == 0 }
    }

    fn gone_within(pid: i32, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        while Instant::now() < deadline {
            if !alive(pid) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    /// Ends a test's process group when the test does, whether or not it passed.
    struct Cleanup(i32);

    impl Drop for Cleanup {
        fn drop(&mut self) {
            unsafe { libc::kill(-self.0, libc::SIGKILL) };
        }
    }

    /// The shell command line of a leader whose one member, started in the
    /// background, reports its pid on stdout. `member` is the member's shell body.
    fn leader_script(leader: &str, member: &str) -> String {
        format!("({member}) & echo $!; {leader}")
    }

    /// The member pid a leader from `leader_script` reports.
    fn member_of(child: &mut std::process::Child) -> i32 {
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let member = line.trim().parse().unwrap();
        assert!(alive(member));
        member
    }

    /// A detached leader in a group of its own, with no supervisor.
    fn group(leader: &str, member: &str) -> (std::process::Child, i32, Cleanup) {
        let mut child = std::process::Command::new("/bin/sh")
            .args(["-c", &leader_script(leader, member)])
            .stdout(Stdio::piped())
            .process_group(0)
            .spawn()
            .unwrap();
        let member = member_of(&mut child);
        let cleanup = Cleanup(child.id() as i32);
        (child, member, cleanup)
    }

    /// A process in a group of its own that ignores SIGTERM, once it does.
    fn ignoring_term() -> (std::process::Child, Cleanup) {
        let mut child = std::process::Command::new("/bin/sh")
            .args(["-c", "trap '' TERM; echo ready; while :; do sleep 1; done"])
            .stdout(Stdio::piped())
            .process_group(0)
            .spawn()
            .unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let cleanup = Cleanup(child.id() as i32);
        (child, cleanup)
    }

    /// A leader launched by `procs` into a supervised group: the leader, the
    /// group id and the member.
    fn supervised(procs: &Procs, leader: &str, member: &str) -> (std::process::Child, i32, i32, Cleanup) {
        supervised_for(procs, None, leader, member)
    }

    /// `supervised`, for a spawn asked for by `session`'s window.
    fn supervised_for(procs: &Procs, session: Option<u32>, leader: &str, member: &str) -> (std::process::Child, i32, i32, Cleanup) {
        let script = leader_script(leader, member);
        let launched = procs.launch(session, |group| {
            std::process::Command::new("/bin/sh").args(["-c", &script]).stdout(Stdio::piped()).process_group(group).spawn()
        });
        let Ok((mut child, group)) = launched else { panic!("the launch failed") };
        let cleanup = Cleanup(group);
        let member = member_of(&mut child);
        (child, group, member, cleanup)
    }

    const IGNORES_TERM: &str = "trap '' TERM; while :; do sleep 1; done";

    #[test]
    fn a_closed_session_ends_only_its_groups_whose_spawn_has_exited() {
        let procs = Procs::default();
        // The leader stands for a launcher such as mapl, the member for its interpreter.
        let (mut orphaned, _, orphan, _a) = supervised_for(&procs, Some(1), "exit 0", IGNORES_TERM);
        orphaned.wait().unwrap();
        let (live, live_group, live_member, _b) = supervised_for(&procs, Some(1), "wait", IGNORES_TERM);
        procs.insert("w1000001:p2", live.id(), Some(live_group), None);
        let (mut other, _, other_member, _c) = supervised_for(&procs, Some(2), "exit 0", IGNORES_TERM);
        other.wait().unwrap();
        procs.end_orphans_of(1);
        assert!(gone_within(orphan, Duration::from_secs(3)), "the closed session's orphan ends");
        assert!(alive(live_member), "a group whose spawn still runs is left to its session's Exit");
        assert!(alive(other_member), "another session's orphan is left alone");
    }

    #[test]
    fn a_spawn_that_exits_after_its_session_closed_has_its_group_ended() {
        let procs = Procs::default();
        let (mut launcher, group, interpreter, _cleanup) = supervised_for(&procs, Some(1), "sleep 30", IGNORES_TERM);
        procs.insert("w1000001:p1", launcher.id(), Some(group), None);
        procs.end_orphans_of(1);
        assert!(alive(interpreter), "a group whose spawn still runs is left to its session's Exit");
        launcher.kill().unwrap();
        launcher.wait().unwrap();
        assert!(alive(interpreter), "the interpreter outlives its launcher");
        procs.exited("w1000001:p1", Some(1), Some(group));
        assert!(gone_within(interpreter, Duration::from_secs(3)), "the launcher's exit ends the closed session's group");
    }

    #[test]
    fn a_supervisor_leads_the_group_its_spawn_joins_and_ends_it_when_dropped() {
        let procs = Procs::default();
        let (leader, group, member, _cleanup) = supervised(&procs, "wait", IGNORES_TERM);
        assert_eq!(procs.tracked_groups(), vec![group]);
        assert_ne!(leader.id() as i32, group, "the spawn does not lead its group");
        assert_eq!(unsafe { libc::getpgid(group) }, group, "the supervisor leads the group");
        assert_eq!(unsafe { libc::getpgid(leader.id() as i32) }, group);
        assert_eq!(unsafe { libc::getpgid(member) }, group);
        for sig in [libc::SIGTERM, libc::SIGHUP, libc::SIGINT] {
            unsafe { libc::kill(group, sig) };
        }
        assert!(!gone_within(group, Duration::from_millis(300)), "the supervisor ignores the signals Tauride's group may get");
        // Dropping the table closes the supervisor's pipe, as Tauride's end does.
        drop(procs);
        assert!(gone_within(member, Duration::from_secs(5)), "the supervisor ends its group at end of input");
    }

    #[test]
    fn reap_ends_a_group_whose_leader_has_exited() {
        let procs = Procs::default();
        let (mut leader, _group, member, _cleanup) = supervised(&procs, "exit 0", IGNORES_TERM);
        leader.wait().unwrap();
        assert!(alive(member), "the member outlives its leader");
        procs.reap();
        assert!(gone_within(member, Duration::from_secs(3)), "reap ends a member that ignores SIGTERM");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_group_that_empties_during_shutdown_keeps_its_supervisor_until_the_last_signal() {
        let procs = std::sync::Arc::new(Procs::default());
        let (mut leader, group, member, _cleanup) = supervised(&procs, "exit 0", "sleep 600");
        leader.wait().unwrap();
        // A spawned process that ignores SIGTERM keeps reap in its grace period.
        let (mut stubborn, _stubborn_cleanup) = ignoring_term();
        procs.insert("p1", stubborn.id(), None, None);
        let reaping = procs.clone();
        let reap = tokio::task::spawn_blocking(move || reaping.reap());
        // SIGTERM ends the member, which leaves the group empty.
        assert!(gone_within(member, Duration::from_secs(3)));
        procs.release_group(group).await;
        assert!(!reap.is_finished(), "reap is still in its grace period");
        assert!(!gone_within(group, Duration::from_millis(200)), "the supervisor is not released while reap holds its group");
        assert!(!reap.is_finished(), "the supervisor lived until reap's last signal");
        tokio::time::timeout(Duration::from_secs(5), reap).await.unwrap().unwrap();
        assert!(!alive(group), "reap ends and reaps the supervisor after its last signal");
        stubborn.wait().unwrap();
    }

    #[test]
    fn signal_reaches_every_member_of_a_detached_spawn() {
        let procs = Procs::default();
        let (mut leader, member, _cleanup) = group("wait", "sleep 600");
        let pid = leader.id();
        procs.insert("p1", pid, Some(pid as i32), None);
        procs.signal("p1", libc::SIGTERM).unwrap();
        assert!(gone_within(member, Duration::from_secs(3)), "the member receives the signal");
        leader.wait().unwrap();
        assert!(procs.signal("missing", libc::SIGTERM).is_err());
    }

    #[test]
    fn signal_reaches_only_the_process_of_a_spawn_without_its_own_group() {
        let procs = Procs::default();
        let (mut leader, member, _cleanup) = group("wait", "sleep 600");
        let pid = leader.id();
        procs.insert("p1", pid, None, None);
        procs.signal("p1", libc::SIGTERM).unwrap();
        leader.wait().unwrap();
        assert!(!gone_within(member, Duration::from_millis(500)), "only the recorded process is signalled");
    }

    #[tokio::test]
    async fn a_group_is_released_once_only_its_supervisor_is_left() {
        let procs = std::sync::Arc::new(Procs::default());
        let (mut leader, group, member, _cleanup) = supervised(&procs, "exit 0", "sleep 600");
        leader.wait().unwrap();
        let watching = procs.clone();
        let released = tokio::spawn(async move { watching.release_group(group).await });
        assert_eq!(has_members(group).await, Some(true));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(procs.tracked_groups(), vec![group], "a group with a live member stays tracked");
        unsafe { libc::kill(member, libc::SIGKILL) };
        tokio::time::timeout(Duration::from_secs(5), released).await.unwrap().unwrap();
        assert!(procs.tracked_groups().is_empty());
        assert!(gone_within(group, Duration::from_secs(5)), "a released supervisor exits");
    }

    #[test]
    fn a_released_group_is_not_signalled() {
        let procs = Procs::default();
        let (_leader, group, member, _cleanup) = supervised(&procs, "wait", "sleep 600");
        procs.forget_group(group);
        assert!(procs.tracked_groups().is_empty());
        assert!(gone_within(group, Duration::from_secs(5)), "a released supervisor exits");
        drop(procs);
        assert!(alive(member), "the released group was not signalled");
    }

    /// How long a holder test waits for the holder's report, and how long the
    /// holder lives if nobody kills it.
    const HOLDER_LIMIT: Duration = Duration::from_secs(10);

    /// Run as its own process by `a_killed_holder_ends_every_group_it_spawned`:
    /// launches two supervised groups whose members ignore SIGTERM, writes
    /// `group member group member` to the file named by TAURIDE_LAUNCH_HOLDER,
    /// and waits to be killed. It exits by itself after HOLDER_LIMIT, which
    /// also ends its groups through their supervisors.
    #[test]
    fn launch_holder() {
        let Some(path) = std::env::var_os("TAURIDE_LAUNCH_HOLDER") else { return };
        let path = std::path::PathBuf::from(path);
        let procs = Procs::default();
        let mut ids = Vec::new();
        for _ in 0..2 {
            let (_leader, group, member, cleanup) = supervised(&procs, "wait", IGNORES_TERM);
            std::mem::forget(cleanup);
            ids.push(format!("{group} {member}"));
        }
        let partial = path.with_extension("partial");
        std::fs::write(&partial, ids.join(" ")).unwrap();
        std::fs::rename(&partial, &path).unwrap();
        std::thread::sleep(HOLDER_LIMIT);
        std::process::exit(1);
    }

    /// Kills the holder process when the test ends, whether or not it passed.
    struct KillOnDrop(std::process::Child);

    impl Drop for KillOnDrop {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// The text of `path` once it exists; fails at once if the holder exits first.
    fn wait_for_report(holder: &mut KillOnDrop, path: &std::path::Path) -> String {
        let deadline = Instant::now() + HOLDER_LIMIT;
        loop {
            if let Ok(text) = std::fs::read_to_string(path) {
                return text;
            }
            if let Some(status) = holder.0.try_wait().unwrap() {
                panic!("the holder exited ({status}) before writing {}", path.display());
            }
            assert!(Instant::now() < deadline, "the holder did not write {} within {HOLDER_LIMIT:?}", path.display());
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Starts a holder, with its report path.
    fn holder(dir: &crate::testutil::TempDir) -> (KillOnDrop, std::path::PathBuf) {
        let path = dir.path().join("holder");
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "proc::tests::launch_holder", "--test-threads=1"])
            .env("TAURIDE_LAUNCH_HOLDER", &path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        (KillOnDrop(child), path)
    }

    fn kill_holder(holder: &mut KillOnDrop) {
        holder.0.kill().unwrap();
        holder.0.wait().unwrap();
    }

    /// Whether process group `group` is empty within `limit`.
    fn group_gone_within(group: i32, limit: Duration) -> bool {
        gone_within(-group, limit)
    }

    #[test]
    fn a_killed_holder_ends_every_group_it_spawned() {
        let d = crate::testutil::TempDir::new("launch");
        let (mut holder, path) = holder(&d);
        let ids: Vec<i32> = wait_for_report(&mut holder, &path).split(' ').map(|n| n.parse().unwrap()).collect();
        assert_eq!(ids.len(), 4, "the holder reports two groups");
        let _cleanup: Vec<Cleanup> = [ids[0], ids[2]].into_iter().map(Cleanup).collect();
        assert!(alive(ids[1]) && alive(ids[3]));
        kill_holder(&mut holder);
        for member in [ids[1], ids[3]] {
            assert!(gone_within(member, Duration::from_secs(5)), "member {member} outlived the killed holder");
        }
        for group in [ids[0], ids[2]] {
            assert!(group_gone_within(group, Duration::from_secs(5)), "group {group} outlived the killed holder");
        }
    }

}

#[cfg(test)]
mod command_tests {
    use super::*;
    use crate::testutil::TempDir;
    use serde_json::Value;
    use std::time::Duration;
    use tauri::test::{mock_app, MockRuntime};
    use tauri::Listener;
    use tokio::sync::mpsc;

    /// Upper bound for an event that must arrive; a test that waits this long has failed.
    const WAIT: Duration = Duration::from_secs(20);

    struct Harness {
        app: tauri::App<MockRuntime>,
        rx: mpsc::UnboundedReceiver<Value>,
        /// Events received while waiting for another process's.
        pending: Vec<Value>,
    }

    impl Harness {
        fn new() -> Harness {
            Harness::with(Procs::default())
        }

        fn with(procs: Procs) -> Harness {
            let app = mock_app();
            app.manage(procs);
            let (tx, rx) = mpsc::unbounded_channel();
            app.listen("ride-proc", move |e| {
                let _ = tx.send(serde_json::from_str(e.payload()).unwrap());
            });
            Harness { app, rx, pending: Vec::new() }
        }

        fn handle(&self) -> AppHandle<MockRuntime> {
            self.app.handle().clone()
        }

        fn procs(&self) -> tauri::State<'_, Procs> {
            self.app.state::<Procs>()
        }

        async fn spawn(&self, id: &str, exe: &str, args: &[&str], opts: Value) -> Result<u32, Value> {
            let args = args.iter().map(|a| a.to_string()).collect();
            proc_spawn(self.handle(), id.into(), exe.into(), args, serde_json::from_value(opts).unwrap()).await
        }

        /// The exit event of process `id`.
        async fn exit_of(&mut self, id: &str) -> Value {
            let is_exit = |e: &Value| e["id"] == id && e["event"] == "exit";
            if let Some(i) = self.pending.iter().position(is_exit) {
                return self.pending.remove(i);
            }
            let (rx, pending) = (&mut self.rx, &mut self.pending);
            tokio::time::timeout(WAIT, async {
                loop {
                    let e = rx.recv().await.expect("event channel closed");
                    if is_exit(&e) {
                        return e;
                    }
                    pending.push(e);
                }
            })
            .await
            .unwrap_or_else(|_| panic!("no exit event for {id}"))
        }
    }

    /// A shell command line: `unix` for /bin/sh, `windows` for cmd.exe.
    fn shell(unix: &str, windows: &str) -> (&'static str, Vec<String>) {
        if cfg!(windows) {
            ("cmd.exe", vec!["/d".into(), "/c".into(), windows.into()])
        } else {
            ("/bin/sh", vec!["-c".into(), unix.into()])
        }
    }

    /// The contents of `path` once it exists and is not empty.
    #[cfg(unix)]
    async fn wait_for_file(path: &str) -> String {
        tokio::time::timeout(WAIT, async {
            loop {
                if let Some(s) = std::fs::read_to_string(path).ok().filter(|s| !s.trim().is_empty()) {
                    return s;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{path} was never written"))
    }

    /// A command that runs until it is killed.
    fn long_running() -> (&'static str, Vec<String>) {
        if cfg!(windows) {
            ("ping.exe", vec!["-n".into(), "600".into(), "127.0.0.1".into()])
        } else {
            ("sleep", vec!["600".into()])
        }
    }

    async fn run(h: &Harness, id: &str, (exe, args): (&str, Vec<String>), opts: Value) -> Result<u32, Value> {
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        h.spawn(id, exe, &args, opts).await
    }

    #[tokio::test]
    async fn spawn_reports_the_pid_and_the_exit_code() {
        let mut h = Harness::new();
        let pid = run(&h, "p1", shell("exit 3", "exit 3"), json!({})).await.unwrap();
        assert!(pid > 0);
        let exit = h.exit_of("p1").await;
        assert_eq!(exit, json!({ "id": "p1", "event": "exit", "code": 3, "signal": null }));
        assert!(h.procs().running.lock().unwrap().is_empty(), "an exited process is forgotten");
    }

    #[tokio::test]
    async fn spawning_a_missing_program_is_enoent_and_registers_nothing() {
        let h = Harness::new();
        let e = h.spawn("p1", "/no/such/program", &[], json!({})).await.unwrap_err();
        assert_eq!(e["code"], json!("ENOENT"));
        assert_eq!(e["message"].as_str().unwrap().split(':').next().unwrap(), "spawn /no/such/program ENOENT");
        assert!(h.procs().running.lock().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn spawning_a_file_that_is_not_executable_is_eacces() {
        let h = Harness::new();
        let d = TempDir::new("proc");
        let file = d.join("data");
        std::fs::write(&file, "x").unwrap();
        let e = h.spawn("p1", &file, &[], json!({})).await.unwrap_err();
        assert_eq!(e["code"], json!("EACCES"));
    }

    #[test]
    fn spawn_errors_have_node_codes() {
        let kind = |k: std::io::ErrorKind| spawn_err(&std::io::Error::from(k), "exe")["code"].clone();
        assert_eq!(kind(std::io::ErrorKind::NotFound), json!("ENOENT"));
        assert_eq!(kind(std::io::ErrorKind::PermissionDenied), json!("EACCES"));
        assert_eq!(kind(std::io::ErrorKind::OutOfMemory), json!("EIO"));
        assert_eq!(kind(std::io::ErrorKind::NotADirectory), json!(if cfg!(windows) { "ENOENT" } else { "EIO" }));
    }

    #[tokio::test]
    async fn spawn_runs_in_cwd_with_exactly_the_given_environment() {
        let mut h = Harness::new();
        let d = TempDir::new("proc");
        let mut env = serde_json::Map::new();
        env.insert("RIDE_TEST_VALUE".into(), json!("from the options"));
        // cmd.exe needs these to start; they are no use to the assertions.
        for k in ["SystemRoot", "ComSpec"] {
            if let Some(v) = std::env::var_os(k).filter(|_| cfg!(windows)) {
                env.insert(k.into(), json!(v.to_string_lossy()));
            }
        }
        let cmd = shell(
            "printf '%s|%s' \"$RIDE_TEST_VALUE\" \"${HOME-unset}\" > out.txt",
            "echo %RIDE_TEST_VALUE%> out.txt",
        );
        run(&h, "p1", cmd, json!({ "cwd": d.path(), "env": env })).await.unwrap();
        assert_eq!(h.exit_of("p1").await["code"], json!(0));
        let out = std::fs::read_to_string(d.path().join("out.txt")).unwrap();
        if cfg!(windows) {
            assert!(out.contains("from the options"), "{out}");
        } else {
            assert_eq!(out, "from the options|unset", "the inherited environment is replaced");
        }
    }

    #[tokio::test]
    async fn an_empty_cwd_means_the_current_directory() {
        let mut h = Harness::new();
        run(&h, "p1", shell("exit 0", "exit 0"), json!({ "cwd": "" })).await.unwrap();
        assert_eq!(h.exit_of("p1").await["code"], json!(0));
    }

    #[tokio::test]
    async fn a_missing_cwd_fails_the_spawn() {
        let h = Harness::new();
        let d = TempDir::new("proc");
        let e = run(&h, "p1", shell("exit 0", "exit 0"), json!({ "cwd": d.join("missing") })).await.unwrap_err();
        assert_eq!(e["code"], json!("ENOENT"));
    }

    #[tokio::test]
    async fn the_kill_of_a_process_that_is_not_running_is_an_error() {
        let h = Harness::new();
        assert_eq!(proc_kill(h.handle(), "nope".into(), None).unwrap_err(), "process nope is not running");
    }

    #[tokio::test]
    async fn kill_ends_the_process_and_exit_follows() {
        let mut h = Harness::new();
        run(&h, "p1", long_running(), json!({})).await.unwrap();
        assert!(h.procs().running.lock().unwrap().contains_key("p1"));
        proc_kill(h.handle(), "p1".into(), None).unwrap();
        let exit = h.exit_of("p1").await;
        if cfg!(unix) {
            assert_eq!(exit["signal"], json!("SIGTERM"), "SIGTERM by default");
            assert_eq!(exit["code"], Value::Null);
        } else {
            // TerminateProcess exits with the code it is given.
            assert_eq!(exit["code"], json!(1));
        }
        assert!(h.procs().running.lock().unwrap().is_empty());
        assert!(proc_kill(h.handle(), "p1".into(), None).is_err(), "a finished process cannot be killed again");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn kill_sends_the_requested_signal_and_exit_names_it() {
        for (requested, expected) in [
            (Some("SIGKILL"), "SIGKILL"),
            (Some("SIGINT"), "SIGINT"),
            (Some("SIGHUP"), "SIGHUP"),
            // Anything else is SIGTERM, as is no signal.
            (Some("SIGUSR1"), "SIGTERM"),
            (Some(""), "SIGTERM"),
        ] {
            let mut h = Harness::new();
            // sleep itself, so that the signal reaches it: a shell would
            // outlive some of them.
            h.spawn("p1", "sleep", &["600"], json!({})).await.unwrap();
            proc_kill(h.handle(), "p1".into(), requested.map(String::from)).unwrap();
            assert_eq!(h.exit_of("p1").await["signal"], json!(expected), "{requested:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn signal_names_cover_the_signals_node_reports() {
        for (n, name) in [
            (libc::SIGTERM, "SIGTERM"),
            (libc::SIGKILL, "SIGKILL"),
            (libc::SIGINT, "SIGINT"),
            (libc::SIGHUP, "SIGHUP"),
            (libc::SIGSEGV, "SIGSEGV"),
            (libc::SIGABRT, "SIGABRT"),
            (libc::SIGUSR1, "SIGUNKNOWN"),
        ] {
            assert_eq!(signal_name(n), name);
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_crash_is_reported_by_signal() {
        let mut h = Harness::new();
        run(&h, "p1", shell("kill -ABRT $$", ""), json!({})).await.unwrap();
        assert_eq!(h.exit_of("p1").await["signal"], json!("SIGABRT"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_detached_spawn_joins_a_supervised_group_and_kill_ends_the_whole_group() {
        let mut h = Harness::new();
        let d = TempDir::new("proc");
        let pidfile = d.join("member.pid");
        let script = "sleep 600 & echo $! > \"$1\"; wait";
        let pid = h.spawn("p1", "/bin/sh", &["-c", script, "_", &pidfile], json!({ "detached": true })).await.unwrap();
        let groups = h.procs().tracked_groups();
        assert_eq!(groups.len(), 1);
        assert_ne!(groups[0], pid as i32, "the supervisor, not the spawn, leads the group");
        assert_eq!(unsafe { libc::getpgid(pid as i32) }, groups[0], "the spawn is in the supervisor's group");
        // The member's pid is written once the shell has started it.
        let member: i32 = wait_for_file(&pidfile).await.trim().parse().unwrap();
        proc_kill(h.handle(), "p1".into(), None).unwrap();
        h.exit_of("p1").await;
        let deadline = std::time::Instant::now() + WAIT;
        while unsafe { libc::kill(member, 0) } == 0 {
            assert!(std::time::Instant::now() < deadline, "the member outlived the kill");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        // Once the group is empty it is forgotten.
        while !h.procs().tracked_groups().is_empty() {
            assert!(std::time::Instant::now() < deadline, "the empty group is still tracked");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_attached_spawn_records_no_group() {
        let mut h = Harness::new();
        run(&h, "p1", shell("exit 0", ""), json!({ "detached": false })).await.unwrap();
        assert!(h.procs().tracked_groups().is_empty());
        h.exit_of("p1").await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_stdin_pipe_stays_open_while_the_process_runs() {
        let mut h = Harness::new();
        // cat ends at end of input.
        h.spawn("p1", "cat", &[], json!({ "stdio": ["pipe", "ignore", "ignore"] })).await.unwrap();
        assert!(h.procs().running.lock().unwrap()["p1"]._stdin.is_some());
        // Closing the pipe is what ends it, with a clean exit rather than a signal.
        h.procs().running.lock().unwrap().get_mut("p1").unwrap()._stdin = None;
        let exit = h.exit_of("p1").await;
        assert_eq!((exit["code"].clone(), exit["signal"].clone()), (json!(0), Value::Null));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn stdio_is_null_unless_piped_or_inherited() {
        let mut h = Harness::new();
        // With stdin null, cat sees end of input at once.
        h.spawn("p1", "cat", &[], json!({})).await.unwrap();
        assert_eq!(h.exit_of("p1").await["code"], json!(0));
        assert!(h.procs().running.lock().unwrap().is_empty());
        h.spawn("p2", "cat", &[], json!({ "stdio": ["ignore", "inherit", "inherit"] })).await.unwrap();
        assert_eq!(h.exit_of("p2").await["code"], json!(0));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn kill_all_ends_every_spawned_process() {
        let mut h = Harness::new();
        let d = TempDir::new("proc");
        let ready = d.join("ready");
        h.spawn("p1", "sleep", &["600"], json!({})).await.unwrap();
        let script = "trap '' TERM; echo ready > \"$1\"; while :; do sleep 1; done";
        h.spawn("p2", "/bin/sh", &["-c", script, "_", &ready], json!({ "detached": true })).await.unwrap();
        // SIGTERM must find the trap installed.
        wait_for_file(&ready).await;
        kill_all(&h.handle());
        assert_eq!(h.exit_of("p1").await["signal"], json!("SIGTERM"));
        // The second ignores SIGTERM and is ended by SIGKILL.
        assert_eq!(h.exit_of("p2").await["signal"], json!("SIGKILL"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn reap_with_nothing_spawned_does_nothing() {
        let h = Harness::new();
        kill_all(&h.handle());
        assert!(h.procs().running.lock().unwrap().is_empty());
    }

    #[cfg(all(unix, feature = "ui-tests"))]
    #[tokio::test]
    async fn spawned_pids_include_what_a_process_started() {
        /// Kills the member when the test ends, whether or not it passed.
        struct Member(i32);
        impl Drop for Member {
            fn drop(&mut self) {
                unsafe { libc::kill(self.0, libc::SIGKILL) };
            }
        }
        let mut h = Harness::new();
        let d = TempDir::new("proc");
        let pidfile = d.join("member.pid");
        let script = "sleep 600 & echo $! > \"$1\"; wait";
        let pid = h.spawn("p1", "/bin/sh", &["-c", script, "_", &pidfile], json!({})).await.unwrap();
        let member: u32 = wait_for_file(&pidfile).await.trim().parse().unwrap();
        let _member = Member(member as i32);
        let pids = h.procs().spawned_pids();
        assert!(pids.contains(&pid) && pids.contains(&member), "{pids:?}");
        proc_kill(h.handle(), "p1".into(), Some("SIGKILL".into())).unwrap();
        h.exit_of("p1").await;
        assert!(h.procs().spawned_pids().is_empty());
    }

    #[cfg(all(unix, feature = "ui-tests"))]
    #[tokio::test]
    async fn the_record_lists_running_spawns_and_their_groups() {
        let d = TempDir::new("proc");
        let file = d.join("spawned.json");
        let mut h = Harness::with(Procs { record: Some(file.clone().into()), ..Procs::default() });
        let read = || serde_json::from_str::<Value>(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let pid = h.spawn("p1", "sleep", &["600"], json!({ "detached": true })).await.unwrap();
        let group = h.procs().tracked_groups()[0];
        assert_eq!(read(), json!({ "pids": [pid], "groups": [group] }));
        proc_kill(h.handle(), "p1".into(), Some("SIGKILL".into())).unwrap();
        h.exit_of("p1").await;
        // The group is dropped from the record once it is empty.
        tokio::time::timeout(WAIT, async {
            while read() != json!({ "pids": [], "groups": [] }) {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("the record still lists the ended spawn: {}", read()));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_missing_detached_program_is_still_enoent() {
        let h = Harness::new();
        let e = h.spawn("p1", "/no/such/program", &[], json!({ "detached": true })).await.unwrap_err();
        assert_eq!(e["code"], json!("ENOENT"));
        assert!(h.procs().tracked_groups().is_empty(), "the supervisor of a failed spawn is released");
    }

    #[cfg(feature = "ui-tests")]
    #[test]
    fn concurrent_publications_leave_the_record_matching_the_table() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        let d = TempDir::new("proc");
        let file = std::path::PathBuf::from(d.join("spawned.json"));
        let procs = Arc::new(Procs { record: Some(file.clone()), ..Procs::default() });
        let done = Arc::new(AtomicBool::new(false));
        let reader = {
            let (file, done) = (file.clone(), done.clone());
            std::thread::spawn(move || {
                let (mut reads, mut invalid) = (0, Vec::new());
                while !done.load(Ordering::Relaxed) {
                    match std::fs::read_to_string(&file) {
                        Ok(text) => {
                            reads += 1;
                            if serde_json::from_str::<Value>(&text).is_err() {
                                invalid.push(text);
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                        Err(e) => panic!("cannot read the record: {e}"),
                    }
                }
                (reads, invalid)
            })
        };
        let writers: Vec<_> = (0..4u32)
            .map(|t| {
                let procs = procs.clone();
                std::thread::spawn(move || {
                    for i in 0..250u32 {
                        let id = format!("t{t}-{i}");
                        procs.insert(&id, t * 1000 + i, None, None);
                        // Every 50th spawn is left running.
                        if i % 50 != 0 {
                            procs.remove(&id);
                        }
                    }
                })
            })
            .collect();
        for w in writers {
            w.join().unwrap();
        }
        done.store(true, Ordering::Relaxed);
        let (reads, invalid) = reader.join().unwrap();
        assert!(reads > 0, "the reader saw the record");
        assert!(invalid.is_empty(), "{} of {reads} reads were not JSON, e.g. {:?}", invalid.len(), invalid[0]);
        let record: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        let mut recorded: Vec<u64> = record["pids"].as_array().unwrap().iter().map(|p| p.as_u64().unwrap()).collect();
        let mut live: Vec<u64> = procs.running.lock().unwrap().values().map(|s| s.pid as u64).collect();
        recorded.sort();
        live.sort();
        assert_eq!(live.len(), 20);
        assert_eq!(recorded, live, "the record matches the table");
        assert_eq!(record["groups"], json!([]));
        assert!(!file.with_extension("partial").exists(), "no partial file is left behind");
    }

    fn exec(args: Value) -> crate::sync::Result {
        exec_sync(&args)
    }

    #[test]
    fn exec_sync_answers_stdout() {
        let out = exec(json!({ "cmd": "echo hello" })).unwrap();
        assert_eq!(out.as_str().unwrap().trim_end(), "hello");
    }

    #[test]
    fn exec_sync_goes_through_the_shell() {
        // A pipeline and a redirect are the shell's, not the program's.
        let cmd = if cfg!(windows) { "echo a & echo b" } else { "echo a; echo b | tr b c" };
        let out = exec(json!({ "cmd": cmd })).unwrap();
        let lines: Vec<&str> = out.as_str().unwrap().lines().map(str::trim_end).collect();
        assert_eq!(lines, if cfg!(windows) { vec!["a", "b"] } else { vec!["a", "c"] });
    }

    #[test]
    fn exec_sync_runs_in_cwd() {
        let d = TempDir::new("exec");
        let sub = d.path().join("here");
        std::fs::create_dir(&sub).unwrap();
        let out = exec(json!({ "cmd": if cfg!(windows) { "cd" } else { "pwd" }, "cwd": sub })).unwrap();
        assert!(out.as_str().unwrap().trim_end().ends_with("here"), "{out}");
        // An empty cwd is the current directory.
        exec(json!({ "cmd": "echo x", "cwd": "" })).unwrap();
    }

    #[test]
    fn exec_sync_needs_a_command() {
        assert_eq!(exec(json!({})).unwrap_err()["code"], json!("EINVAL"));
        assert_eq!(exec(json!({ "cmd": 7 })).unwrap_err()["code"], json!("EINVAL"));
    }

    #[test]
    fn exec_sync_failure_carries_status_and_both_streams() {
        let cmd = if cfg!(windows) { "echo out& echo oops 1>&2& exit 4" } else { "echo out; echo oops >&2; exit 4" };
        let e = exec(json!({ "cmd": cmd })).unwrap_err();
        assert_eq!(e["code"], json!("ECMDFAIL"));
        assert_eq!(e["status"], json!(4));
        assert_eq!(e["stdout"].as_str().unwrap().trim_end(), "out");
        assert_eq!(e["stderr"].as_str().unwrap().trim_end(), "oops");
        let message = e["message"].as_str().unwrap();
        assert!(message.starts_with(&format!("Command failed: {cmd}\n")) && message.contains("oops"), "{message}");
    }

    #[test]
    fn exec_sync_in_a_missing_directory_is_enoent() {
        let d = TempDir::new("exec");
        let e = exec(json!({ "cmd": "echo x", "cwd": d.join("missing") })).unwrap_err();
        assert_eq!(e["code"], json!("ENOENT"));
    }

    #[test]
    fn exec_sync_times_out_and_ends_the_command() {
        let cmd = if cfg!(windows) { "ping -n 10 127.0.0.1 > nul" } else { "exec sleep 600" };
        let started = std::time::Instant::now();
        let e = exec(json!({ "cmd": cmd, "timeout": 150 })).unwrap_err();
        assert_eq!(e["code"], json!("ETIMEDOUT"));
        assert!(e["message"].as_str().unwrap().contains(cmd));
        assert!(started.elapsed() < WAIT);
    }

    #[test]
    fn a_zero_timeout_means_none() {
        exec(json!({ "cmd": "echo x", "timeout": 0 })).unwrap();
    }

    #[test]
    fn exec_sync_drains_output_larger_than_a_pipe_buffer() {
        // 1 MiB on stdout and on stderr; an undrained pipe would block the command.
        let cmd = if cfg!(windows) {
            "powershell -NoProfile -Command \"[Console]::Out.Write('x' * 1048576); [Console]::Error.Write('y' * 1048576)\""
        } else {
            "head -c 1048576 /dev/zero | tr '\\0' x; head -c 1048576 /dev/zero | tr '\\0' y >&2"
        };
        let out = exec(json!({ "cmd": cmd, "timeout": 60_000 })).unwrap();
        assert_eq!(out.as_str().unwrap().len(), 1_048_576);
    }

    /// Windows counterparts of the unix signal and process-group tests: a
    /// kill is `TerminateProcess` whatever signal is named, and `detached`
    /// has no meaning.
    #[cfg(windows)]
    mod windows {
        use super::*;

        #[tokio::test]
        async fn any_named_signal_terminates_the_process_outright() {
            for signal in [None, Some("SIGINT"), Some("SIGKILL"), Some("SIGHUP"), Some("unknown")] {
                let mut h = Harness::new();
                run(&h, "p1", long_running(), json!({})).await.unwrap();
                proc_kill(h.handle(), "p1".into(), signal.map(String::from)).unwrap();
                let exit = h.exit_of("p1").await;
                assert_eq!(exit["code"], json!(1), "{signal:?}");
                assert_eq!(exit["signal"], Value::Null, "Windows has no signals to report");
            }
        }

        #[tokio::test]
        async fn a_detached_spawn_is_an_ordinary_spawn() {
            let mut h = Harness::new();
            run(&h, "p1", long_running(), json!({ "detached": true })).await.unwrap();
            proc_kill(h.handle(), "p1".into(), None).unwrap();
            assert_eq!(h.exit_of("p1").await["code"], json!(1));
        }

        #[tokio::test]
        async fn a_spawned_process_is_in_the_job_that_ends_it_with_tauride() {
            use windows_sys::Win32::Foundation::CloseHandle;
            use windows_sys::Win32::System::JobObjects::IsProcessInJob;
            use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
            let mut h = Harness::new();
            let pid = run(&h, "p1", long_running(), json!({})).await.unwrap();
            let job = job::handle().expect("the job object exists");
            let mut inside = 0;
            unsafe {
                let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                assert!(!process.is_null(), "{}", std::io::Error::last_os_error());
                let ok = IsProcessInJob(process, job, &mut inside);
                CloseHandle(process);
                assert_ne!(ok, 0, "{}", std::io::Error::last_os_error());
            }
            proc_kill(h.handle(), "p1".into(), None).unwrap();
            h.exit_of("p1").await;
            assert_ne!(inside, 0, "the spawned process is in Tauride's job");
        }

        #[tokio::test]
        async fn the_exit_code_of_a_process_that_ends_itself_is_reported() {
            let mut h = Harness::new();
            run(&h, "p1", shell("", "exit 7"), json!({})).await.unwrap();
            assert_eq!(h.exit_of("p1").await["code"], json!(7));
        }

        #[cfg(feature = "ui-tests")]
        #[tokio::test]
        async fn kill_all_ends_every_spawned_process_and_what_they_started() {
            let mut h = Harness::new();
            // cmd.exe starts ping as a child; taskkill /T must reach it.
            let wrapped = || shell("", "ping -n 600 127.0.0.1 > nul");
            run(&h, "p1", wrapped(), json!({})).await.unwrap();
            run(&h, "p2", wrapped(), json!({})).await.unwrap();
            kill_all(&h.handle());
            assert_eq!(h.exit_of("p1").await["code"], json!(1));
            assert_eq!(h.exit_of("p2").await["code"], json!(1));
        }

        #[cfg(feature = "ui-tests")]
        #[tokio::test]
        async fn spawned_pids_are_the_spawned_processes_alone() {
            let mut h = Harness::new();
            let pid = run(&h, "p1", long_running(), json!({})).await.unwrap();
            assert_eq!(h.procs().spawned_pids(), vec![pid]);
            proc_kill(h.handle(), "p1".into(), None).unwrap();
            h.exit_of("p1").await;
            assert!(h.procs().spawned_pids().is_empty());
        }
    }
}
