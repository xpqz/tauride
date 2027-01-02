//! Tauride's windows. The pages create and drive them through Tauri's JS
//! window API (src/wm.js); this module adds what every window needs from
//! the Rust side, and the few operations that API lacks.
//!
//! One process runs any number of sessions, each in its own window with its
//! own helper windows (dialog, status, floating editors). A
//! window's id says which session it belongs to: session k owns the ids
//! k * SESSION_SPAN + 1 (its session window) and up. The label is "main"
//! for id 1, the first session's window, and "w<id>" otherwise, as RIDE
//! passes numeric window ids between windows.

use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};

pub const SESSION_SPAN: u32 = 1_000_000;

pub fn label_of(id: u32) -> String {
    if id == 1 { "main".into() } else { format!("w{id}") }
}

pub fn id_of(label: &str) -> u32 {
    if label == "main" {
        return 1;
    }
    label.strip_prefix('x').unwrap_or_else(|| label.trim_start_matches('w')).parse().unwrap_or(0)
}

/// Whether `label` is that of a window created for a page that is not
/// Tauride's own ("x<id>", src/wm_core.js). No capability names such a window.
pub fn shows_outside_page(label: &str) -> bool {
    label.starts_with('x')
}

pub fn session_of(id: u32) -> u32 {
    id / SESSION_SPAN
}

pub fn is_session_window(id: u32) -> bool {
    id % SESSION_SPAN == 1
}

/// Whether `label` is another window of the session that `session_label`'s
/// window leads, which closes with it.
fn is_helper_of(label: &str, session_label: &str) -> bool {
    let (id, session_id) = (id_of(label), id_of(session_label));
    id != session_id && session_of(id) == session_of(session_id)
}

/// Whether the app exits once a session window is gone: when it was the last
/// one, except on macOS, which keeps running with no windows unless quitting.
fn exits_with_last_session(last: bool, macos: bool, quitting: bool) -> bool {
    last && (!macos || quitting)
}

/// The next session's number; the first session (0) opens at startup.
static NEXT_SESSION: AtomicU32 = AtomicU32::new(1);

/// Environment overrides for each session window, as Electron RIDE passed
/// them to the process it spawned for a new session.
static SESSION_ENV: Mutex<Option<HashMap<String, Map<String, Value>>>> = Mutex::new(None);

/// The environment overrides for a session window, for the shim (sync op).
pub fn session_env(label: &str) -> Value {
    SESSION_ENV.lock().unwrap().as_ref().and_then(|m| m.get(label).cloned()).map(Value::Object).unwrap_or(Value::Null)
}

/// A session window: the first is built at startup, the others by
/// open_session.
pub fn session_window<R: Runtime, M: Manager<R>>(manager: &M, label: &str) -> tauri::Result<tauri::WebviewWindow<R>> {
    let (pos, width, height) = crate::winstate::restore(manager.app_handle(), "launchWin");
    let app = manager.app_handle();
    let mut b = WebviewWindowBuilder::new(manager, label, WebviewUrl::App("index.html".into()))
        .title("Tauride")
        .inner_size(width, height)
        .maximized(crate::winstate::was_maximized(app, "launchWin"))
        .theme(crate::theme::native(app));
    // macOS paints this behind the title bar too.
    #[cfg(not(target_os = "macos"))]
    {
        b = b.background_color(crate::theme::background(app));
    }
    if let Some(pos) = pos {
        let (x, y) = cascaded(pos, id_of(label));
        b = b.position(x, y);
    }
    b.build()
}

/// Where a session window opens: later sessions cascade from the saved
/// position, a step of 30 for each, wrapping after eight.
fn cascaded((x, y): (f64, f64), id: u32) -> (f64, f64) {
    let k = f64::from(session_of(id) % 8) * 30.0;
    (x + k, y + k)
}

/// Set by quit_all: the app exits once the last session window is gone.
/// Elsewhere that is always so; macOS keeps running with no windows.
static QUITTING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Cmd-Q: close every session window (each runs RIDE's quit prompt), then
/// exit. If a session cancels, the app keeps running and the flag is reset
/// when the next session window opens.
#[tauri::command]
pub fn quit_all<R: Runtime>(app: AppHandle<R>) {
    QUITTING.store(true, Ordering::Relaxed);
    let sessions: Vec<_> = app.webview_windows().into_iter().filter(|(l, _)| is_session_window(id_of(l))).collect();
    if sessions.is_empty() {
        app.exit(0);
    }
    for (_, w) in sessions {
        let _ = w.close();
    }
}

/// A new session in its own window. `env` overrides the startup
/// environment for that window, so RIDE_SPAWN, RIDE_CONNECT, RIDE_LISTEN
/// and the like say what the session does, as for a spawned RIDE.
pub fn open_session<R: Runtime>(app: &AppHandle<R>, env: Map<String, Value>) -> Result<u32, String> {
    let (id, label) = register_session(env);
    session_window(app, &label).map_err(|e| e.to_string())?;
    Ok(id)
}

/// Numbers a new session and records its environment. A session opening
/// ends a quit in progress.
fn register_session(env: Map<String, Value>) -> (u32, String) {
    QUITTING.store(false, Ordering::Relaxed);
    let id = NEXT_SESSION.fetch_add(1, Ordering::Relaxed) * SESSION_SPAN + 1;
    let label = label_of(id);
    SESSION_ENV.lock().unwrap().get_or_insert_with(HashMap::new).insert(label.clone(), env);
    (id, label)
}

/// Async, as building a window from a synchronous command deadlocks on
/// Windows.
#[tauri::command]
pub async fn session_new<R: Runtime>(app: AppHandle<R>, env: Map<String, Value>) -> Result<u32, String> {
    open_session(&app, env)
}

/// Every window, however it was created: close requests go to the page
/// first, session windows' geometry is saved, a session's helper windows
/// close with its session window (as Electron children close with their
/// parent), the app exits with the last session window (macOS: only when
/// quitting), and each window takes the native theme (theme.rs).
pub fn watch<R: Runtime>(w: &Window<R>) {
    let app = w.app_handle().clone();
    let label = w.label().to_owned();
    let id = id_of(&label);
    crate::theme::apply(w);
    w.on_window_event(move |e| {
        // A page that is not Tauride's own has no shim to answer a close request.
        if let (WindowEvent::CloseRequested { api, .. }, false) = (e, shows_outside_page(&label)) {
            api.prevent_close();
            let _ = app.emit("ride-close-request", json!({ "id": id }));
        }
        // Linux reads the OS theme from the desktop portal instead: GTK
        // reports the theme Tauride set.
        #[cfg(not(target_os = "linux"))]
        if let WindowEvent::ThemeChanged(t) = e {
            crate::theme::system_changed(&app, *t);
        }
        if !is_session_window(id) {
            return;
        }
        match e {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => crate::winstate::schedule_save(&app, &label),
            WindowEvent::CloseRequested { .. } => crate::winstate::save_now(&app, &label),
            WindowEvent::Destroyed => {
                if let Some(m) = SESSION_ENV.lock().unwrap().as_mut() {
                    m.remove(&label);
                }
                #[cfg(unix)]
                if let Some(procs) = app.try_state::<crate::proc::Procs>() {
                    procs.end_orphans_of(session_of(id));
                }
                let others = app.webview_windows();
                for (l, ww) in &others {
                    if is_helper_of(l, &label) {
                        let _ = ww.destroy();
                    }
                }
                let last = !others.keys().any(|l| *l != label && is_session_window(id_of(l)));
                if exits_with_last_session(last, cfg!(target_os = "macos"), QUITTING.load(Ordering::Relaxed)) {
                    app.exit(0);
                }
            }
            _ => {}
        }
    });
}
/// Whether the window's DevTools are open. WebView2 cannot report this (wry's
/// `is_devtools_open` is always false there), so on Windows the DevTools window
/// itself is looked up.
pub fn devtools_open<R: Runtime>(w: &tauri::WebviewWindow<R>) -> bool {
    #[cfg(windows)]
    {
        w.url().is_ok_and(|url| devtools::find(&devtools::title(&url)).is_some())
    }
    #[cfg(not(windows))]
    {
        w.is_devtools_open()
    }
}

/// Closes the window's DevTools. WebView2 has no call for it (wry's
/// `close_devtools` does nothing there), so on Windows the DevTools window is
/// asked to close.
fn close_devtools<R: Runtime>(w: &tauri::WebviewWindow<R>) {
    #[cfg(windows)]
    if let Some(window) = w.url().ok().and_then(|url| devtools::find(&devtools::title(&url))) {
        devtools::close(window);
    }
    #[cfg(not(windows))]
    w.close_devtools();
}

/// WebView2 shows a page's DevTools in a top-level window of its browser
/// process, titled after the page's URL. Each WebView2 browser process is a
/// child of the process that created it, so only windows of this process's
/// children can be its DevTools.
#[cfg(windows)]
mod devtools {
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, INVALID_HANDLE_VALUE, LPARAM};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE,
    };

    /// The title of the DevTools window of the page at `url`.
    pub(super) fn title(url: &tauri::Url) -> String {
        let text = url.as_str();
        format!("DevTools - {}", text.split_once("://").map_or(text, |(_, rest)| rest))
    }

    /// The processes this process started.
    fn children() -> Vec<u32> {
        let mut found = Vec::new();
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE {
                return found;
            }
            let me = std::process::id();
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snapshot, &mut entry) != 0;
            while more {
                if entry.th32ParentProcessID == me {
                    found.push(entry.th32ProcessID);
                }
                more = Process32NextW(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
        }
        found
    }

    struct Search {
        title: Vec<u16>,
        owners: Vec<u32>,
        found: HWND,
    }

    unsafe extern "system" fn visit(window: HWND, data: LPARAM) -> BOOL {
        let search = &mut *(data as *mut Search);
        if IsWindowVisible(window) == 0 {
            return 1;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        if !search.owners.contains(&pid) {
            return 1;
        }
        let mut text = [0u16; 1024];
        let length = GetWindowTextW(window, text.as_mut_ptr(), text.len() as i32);
        if length > 0 && text[..length as usize] == search.title[..] {
            search.found = window;
            return 0;
        }
        1
    }

    /// The visible top-level window titled `title` that belongs to a child of this process.
    pub(super) fn find(title: &str) -> Option<HWND> {
        let mut search = Search { title: title.encode_utf16().collect(), owners: children(), found: std::ptr::null_mut() };
        if search.owners.is_empty() {
            return None;
        }
        unsafe {
            EnumWindows(Some(visit), &mut search as *mut Search as LPARAM);
        }
        (!search.found.is_null()).then_some(search.found)
    }

    pub(super) fn close(window: HWND) {
        unsafe {
            PostMessageW(window, WM_CLOSE, 0, 0);
        }
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn the_title_is_the_url_without_its_scheme() {
            let url = tauri::Url::parse("http://tauri.localhost/index.html?type=editor&appid=ride_1").unwrap();
            assert_eq!(super::title(&url), "DevTools - tauri.localhost/index.html?type=editor&appid=ride_1");
            let root = tauri::Url::parse("http://tauri.localhost/").unwrap();
            assert_eq!(super::title(&root), "DevTools - tauri.localhost/");
        }

        #[test]
        fn a_title_no_window_of_a_child_has_is_not_found() {
            assert!(super::find("DevTools - no such page").is_none());
        }
    }
}


/// What Tauri's JS window API cannot do to another window: run a script in
/// it, print it, toggle its devtools, or point it at another URL (relative
/// to its current one).
#[tauri::command]
pub fn win_op<R: Runtime>(app: AppHandle<R>, label: String, op: String, arg: Option<String>) -> Result<(), String> {
    let w = app.get_webview_window(&label).ok_or_else(|| format!("no window {label}"))?;
    let arg = arg.unwrap_or_default();
    let r = match op.as_str() {
        "eval" => w.eval(&arg),
        "print" => w.print(),
        "toggleDevTools" => {
            if devtools_open(&w) {
                close_devtools(&w);
                // Closing the inspector leaves the webview without native keyboard focus.
                w.as_ref().set_focus()
            } else {
                w.open_devtools();
                Ok(())
            }
        }
        "navigate" => {
            let url = w.url().map_err(|e| e.to_string())?.join(&arg).map_err(|e| e.to_string())?;
            // Only a window labelled for it shows a page that is not Tauride's own.
            if !shows_outside_page(&label) && !crate::is_own_page(&app, &url) {
                return Err(format!("window {label} cannot show {url}"));
            }
            w.navigate(url)
        }
        _ => return Err(format!("unknown window operation {op}")),
    };
    r.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::{mock_app, MockRuntime};

    #[test]
    fn the_first_session_window_is_main() {
        assert_eq!(label_of(1), "main");
        assert_eq!(id_of("main"), 1);
    }

    #[test]
    fn other_windows_are_labelled_w_and_their_id() {
        assert_eq!(label_of(2), "w2");
        assert_eq!(label_of(SESSION_SPAN + 1), "w1000001");
        assert_eq!(id_of("w2"), 2);
        assert_eq!(id_of("w1000001"), SESSION_SPAN + 1);
    }

    #[test]
    fn a_window_for_an_outside_page_is_labelled_x_and_keeps_its_id() {
        assert_eq!(id_of("x2"), 2);
        assert_eq!(id_of("x1000002"), SESSION_SPAN + 2);
        assert!(shows_outside_page("x2"));
        assert!(!shows_outside_page("main"));
        assert!(!shows_outside_page("w2"));
        assert!(is_helper_of("x1000002", &label_of(SESSION_SPAN + 1)));
        assert!(!is_session_window(id_of("x2")));
    }

    #[test]
    fn labels_and_ids_round_trip() {
        for id in [1, 2, 3, 999_999, SESSION_SPAN, SESSION_SPAN + 1, 7 * SESSION_SPAN + 42, u32::MAX] {
            assert_eq!(id_of(&label_of(id)), id, "{id}");
        }
    }

    #[test]
    fn labels_that_are_not_window_labels_have_id_zero() {
        for label in ["", "w", "window", "wx1", "w-1", "main2", "1"] {
            let id = id_of(label);
            // "1" parses as a number; the others do not.
            assert_eq!(id, if label == "1" { 1 } else { 0 }, "{label}");
        }
        assert_eq!(id_of("w4294967296"), 0, "an id past u32 is not an id");
    }

    #[test]
    fn a_window_belongs_to_the_session_its_id_range_names() {
        assert_eq!(session_of(1), 0);
        assert_eq!(session_of(SESSION_SPAN - 1), 0);
        assert_eq!(session_of(SESSION_SPAN), 1);
        assert_eq!(session_of(SESSION_SPAN + 1), 1);
        assert_eq!(session_of(3 * SESSION_SPAN + 17), 3);
        assert_eq!(session_of(0), 0);
    }

    #[test]
    fn each_session_has_one_session_window_at_its_first_id() {
        assert!(is_session_window(1));
        assert!(is_session_window(SESSION_SPAN + 1));
        assert!(is_session_window(5 * SESSION_SPAN + 1));
        assert!(!is_session_window(2));
        assert!(!is_session_window(SESSION_SPAN));
        assert!(!is_session_window(SESSION_SPAN + 2));
        assert!(!is_session_window(0));
        // A label that is not a window label has no session window.
        assert!(!is_session_window(id_of("bogus")));
    }

    #[test]
    fn helpers_are_the_other_windows_of_the_same_session() {
        let session = label_of(SESSION_SPAN + 1);
        assert!(is_helper_of(&label_of(SESSION_SPAN + 2), &session));
        assert!(is_helper_of(&label_of(SESSION_SPAN + 500), &session));
        assert!(!is_helper_of(&session, &session), "the session window is not its own helper");
        assert!(!is_helper_of("main", &session));
        assert!(!is_helper_of(&label_of(2 * SESSION_SPAN + 2), &session));
        assert!(is_helper_of("w2", "main"));
        assert!(is_helper_of("w999999", "main"));
        assert!(!is_helper_of("w1000002", "main"));
    }

    #[test]
    fn the_app_exits_with_its_last_session_window_except_on_macos_unless_quitting() {
        assert!(exits_with_last_session(true, false, false));
        assert!(exits_with_last_session(true, false, true));
        assert!(!exits_with_last_session(true, true, false), "macOS keeps running with no windows");
        assert!(exits_with_last_session(true, true, true), "but not when quitting");
        for macos in [false, true] {
            for quitting in [false, true] {
                assert!(!exits_with_last_session(false, macos, quitting), "another session remains");
            }
        }
    }

    fn env(pairs: Value) -> Map<String, Value> {
        pairs.as_object().unwrap().clone()
    }

    #[test]
    fn later_sessions_cascade_from_the_saved_position() {
        assert_eq!(cascaded((10.0, 20.0), 1), (10.0, 20.0));
        assert_eq!(cascaded((10.0, 20.0), 2), (10.0, 20.0), "helpers of session 0 do not cascade");
        assert_eq!(cascaded((10.0, 20.0), SESSION_SPAN + 1), (40.0, 50.0));
        assert_eq!(cascaded((10.0, 20.0), 3 * SESSION_SPAN + 1), (100.0, 110.0));
        assert_eq!(cascaded((10.0, 20.0), 8 * SESSION_SPAN + 1), (10.0, 20.0), "the ninth wraps");
        assert_eq!(cascaded((-50.0, 0.0), 2 * SESSION_SPAN + 7), (10.0, 60.0));
    }

    fn window(app: &tauri::App<MockRuntime>, label: &str) -> tauri::WebviewWindow<MockRuntime> {
        WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into())).build().unwrap()
    }

    /// `QUITTING` and the session counter are process-wide, so everything
    /// that depends on them, `quit_all` included, runs in this one test.
    #[test]
    fn sessions_are_numbered_with_their_environment_and_quitting_is_recorded() {
        QUITTING.store(true, Ordering::Relaxed);
        let (first, label) = register_session(env(json!({ "RIDE_SPAWN": "/usr/bin/dyalog" })));
        assert!(!QUITTING.load(Ordering::Relaxed), "a new session cancels a quit in progress");
        let (second, second_label) = register_session(env(json!({ "RIDE_CONNECT": "host:4502" })));

        assert!(is_session_window(first) && is_session_window(second));
        assert!(session_of(first) >= 1, "session 0 is the one opened at startup");
        assert_eq!(session_of(second), session_of(first) + 1);
        assert_eq!(label, label_of(first));
        assert_eq!(session_env(&label), json!({ "RIDE_SPAWN": "/usr/bin/dyalog" }));
        assert_eq!(session_env(&second_label), json!({ "RIDE_CONNECT": "host:4502" }));
        assert_eq!(session_env("main-without-overrides"), Value::Null);

        // quit_all records the quit and asks every session window to close. The
        // mock runtime has no monitors, which `session_window` needs to restore
        // a position, so the windows are built directly.
        let app = mock_app();
        window(&app, "main");
        window(&app, &label_of(SESSION_SPAN + 1));
        window(&app, &label_of(SESSION_SPAN + 2));
        quit_all(app.handle().clone());
        assert!(QUITTING.load(Ordering::Relaxed));
        QUITTING.store(false, Ordering::Relaxed);
    }

    #[test]
    fn win_op_needs_an_existing_window_and_a_known_operation() {
        let app = mock_app();
        window(&app, "main");
        let handle = app.handle().clone();
        assert_eq!(win_op(handle.clone(), "w77".into(), "eval".into(), None).unwrap_err(), "no window w77");
        assert_eq!(win_op(handle, "main".into(), "explode".into(), None).unwrap_err(), "unknown window operation explode");
    }

    #[test]
    fn win_op_runs_eval_print_and_devtools_requests() {
        let app = mock_app();
        window(&app, "main");
        let handle = app.handle();
        win_op(handle.clone(), "main".into(), "eval".into(), Some("1+1".into())).unwrap();
        win_op(handle.clone(), "main".into(), "eval".into(), None).unwrap();
        win_op(handle.clone(), "main".into(), "print".into(), None).unwrap();
        win_op(handle.clone(), "main".into(), "toggleDevTools".into(), None).unwrap();
    }

    #[test]
    fn win_op_navigates_relative_to_the_current_url() {
        let app = mock_app();
        let w = window(&app, "main");
        let before = w.url().unwrap();
        win_op(app.handle().clone(), "main".into(), "navigate".into(), Some("about.html".into())).unwrap();
        assert_eq!(w.url().unwrap(), before.join("about.html").unwrap());
        assert_eq!(w.url().unwrap().path(), "/about.html");
        let e = win_op(app.handle().clone(), "main".into(), "navigate".into(), Some("http://[".into())).unwrap_err();
        assert!(!e.is_empty());
    }

    #[test]
    fn win_op_navigates_only_an_x_window_away_from_the_app() {
        let app = mock_app();
        let w = window(&app, "main");
        let before = w.url().unwrap();
        for target in ["ridefile://localhost/tmp/ib3500.html", "https://example.com/"] {
            let e = win_op(app.handle().clone(), "main".into(), "navigate".into(), Some(target.into())).unwrap_err();
            assert!(e.contains("cannot show"), "{e}");
            assert_eq!(w.url().unwrap(), before);
        }
        let x = window(&app, "x2");
        win_op(app.handle().clone(), "x2".into(), "navigate".into(), Some("ridefile://localhost/tmp/ib3500.html".into())).unwrap();
        assert_eq!(x.url().unwrap().scheme(), "ridefile");
    }
}
