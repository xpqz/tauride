mod dialog;
mod fonts;
mod integration;
mod menu;
mod native_services;
mod net;
mod proc;
mod ssh;
mod sync;
#[cfg(test)]
mod testutil;
mod theme;
mod transcript;
mod win;
mod winstate;
#[cfg(feature = "ui-tests")]
mod ui_tests;

use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::http::{Request, Response};
use tauri::{AppHandle, Emitter, Manager, Runtime};

// shim_core.js is the shim's pure part; both are injected as one script.
const SHIM: &str = concat!(
    include_str!("../../tauri/shim_core.js"),
    "\n",
    include_str!("../../tauri/shim.js")
);

/// Opens the Find bar of WebView2, which can only be asked for through its API. The other webviews
/// have none.
#[cfg(windows)]
#[tauri::command]
async fn find_bar(window: tauri::WebviewWindow) -> Result<(), String> {
    use webview2_com::FindStartCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment15, ICoreWebView2_28};
    use windows_core::{w, Interface};
    let (send, receive) = tokio::sync::oneshot::channel();
    window.with_webview(move |webview| {
        // An empty term shows the bar without searching.
        let open = || unsafe {
            let find = webview.controller().CoreWebView2()?.cast::<ICoreWebView2_28>()?.Find()?;
            let options = webview.environment().cast::<ICoreWebView2Environment15>()?.CreateFindOptions()?;
            options.SetFindTerm(w!(""))?;
            find.Start(&options, &FindStartCompletedHandler::create(Box::new(|_| Ok(()))))
        };
        let _ = send.send(open().map_err(|error: windows_core::Error| error.to_string()));
    }).map_err(|error| error.to_string())?;
    receive.await.map_err(|error| error.to_string())?
}

#[tauri::command]
fn log(level: String, msg: String) {
    eprintln!("[webview {level}] {msg}");
}

#[cfg(feature = "ui-tests")]
#[tauri::command]
async fn ui_test_window_state(app: AppHandle, label: String) -> Result<Value, String> {
    let w = app.get_webview_window(&label).ok_or_else(|| format!("no window {label}"))?;
    let size = w.inner_size().map_err(|e| e.to_string())?;
    let focused = ui_tests::focused(&w).await?;
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let sheet_focused = ui_tests::owned_sheet_focused(&w).await?;
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    let sheet_focused = false;
    #[cfg(target_os = "macos")]
    let native_constraints = {
        let (send, receive) = tokio::sync::oneshot::channel();
        let target = w.clone();
        w.run_on_main_thread(move || {
            let result = target.ns_window().map_err(|e| e.to_string()).map(|pointer| {
                let window = unsafe { &*(pointer as *const objc2_app_kit::NSWindow) };
                let size = |s: objc2_foundation::NSSize| json!({ "width": s.width, "height": s.height });
                json!({
                    "contentMinSize": size(window.contentMinSize()),
                    "contentMaxSize": size(window.contentMaxSize()),
                })
            });
            let _ = send.send(result);
        }).map_err(|e| e.to_string())?;
        receive.await.map_err(|e| e.to_string())??
    };
    #[cfg(not(target_os = "macos"))]
    let native_constraints = Value::Null;
    Ok(json!({
        "label": label,
        "title": w.title().map_err(|e| e.to_string())?,
        "visible": w.is_visible().map_err(|e| e.to_string())?,
        "minimized": w.is_minimized().map_err(|e| e.to_string())?,
        "focused": focused,
        "devtoolsOpen": win::devtools_open(&w),
        "sheetFocused": sheet_focused,
        "width": size.width,
        "height": size.height,
        "nativeConstraints": native_constraints,
    }))
}

/// Electron's app.getPath('userData') for this product, so the Tauri build
/// shares prefs.json, connections.json and winstate.json with Electron RIDE.
pub fn user_data_dir() -> PathBuf {
    data_dir_in(|name| std::env::var_os(name))
}

/// `user_data_dir` for the environment `var` describes.
fn data_dir_in(var: impl Fn(&str) -> Option<std::ffi::OsString>) -> PathBuf {
    #[cfg(windows)]
    let base = var("APPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    #[cfg(not(windows))]
    let base = var("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| var("HOME").map(|h| PathBuf::from(h).join(".config")))
        .unwrap_or_else(std::env::temp_dir);
    base.join("Ride-4.8")
}

/// Creates `dir` if need be and, on macOS and Linux, keeps it to the user:
/// it holds session transcripts, the input history and saved connections.
fn private_dir(dir: &std::path::Path) {
    let _ = std::fs::create_dir_all(dir);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(e) = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)) {
            eprintln!("tauride: {} could not be made private to the user: {e}", dir.display());
        }
    }
}

fn network_interfaces() -> Value {
    let mut by_name = serde_json::Map::new();
    for iface in if_addrs::get_if_addrs().unwrap_or_default() {
        let family = if iface.ip().is_ipv4() { "IPv4" } else { "IPv6" };
        let entry = json!({ "address": iface.ip().to_string(), "family": family, "internal": iface.is_loopback() });
        by_name
            .entry(iface.name.clone())
            .or_insert_with(|| Value::Array(vec![]))
            .as_array_mut()
            .unwrap()
            .push(entry);
    }
    Value::Object(by_name)
}

/// Everything RIDE reads synchronously at startup, injected before any page
/// script runs.
fn init_payload() -> Value {
    let env: serde_json::Map<String, Value> =
        std::env::vars().map(|(k, v)| (k, Value::from(v))).collect();
    let user_data = user_data_dir();
    private_dir(&user_data);
    json!({
        "env": env,
        "argv": std::env::args().collect::<Vec<_>>(),
        "pid": std::process::id(),
        "platform": std::env::consts::OS,
        "arch": if cfg!(target_arch = "x86_64") { "x64" } else { std::env::consts::ARCH },
        "cwd": std::env::current_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
        "paths": {
            "home": std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default(),
            "temp": std::env::temp_dir().to_string_lossy(),
            "userData": user_data.to_string_lossy(),
            "exe": std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
        },
        "locale": std::env::var("LC_ALL").or_else(|_| std::env::var("LANG")).unwrap_or_else(|_| "en_US".into()),
        "networkInterfaces": network_interfaces(),
        "versions": { "tauri": tauri::VERSION },
    })
}

/// Whether `url` is one of Tauride's own pages: the app's origin, or the
/// development server's.
fn own_page(url: &tauri::Url, windows: bool, dev: Option<&tauri::Url>) -> bool {
    let app = url.port().is_none()
        && if windows {
            matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost")
        } else {
            url.scheme() == "tauri" && url.host_str() == Some("localhost")
        };
    app || dev.is_some_and(|d| d.scheme() == url.scheme() && d.host_str() == url.host_str() && d.port_or_known_default() == url.port_or_known_default())
}

/// The development server, whose pages are Tauride's own in a development
/// build only.
fn dev_server<R: Runtime>(app: &AppHandle<R>) -> Option<&tauri::Url> {
    app.config().build.dev_url.as_ref().filter(|_| tauri::is_dev())
}

/// Whether `url` is one of Tauride's own pages in this build of `app`.
pub(crate) fn is_own_page<R: Runtime>(app: &AppHandle<R>, url: &tauri::Url) -> bool {
    own_page(url, cfg!(windows), dev_server(app))
}

/// `own_page` as a JavaScript condition on the page's location, false in a
/// window labelled for a page that is not Tauride's own.
fn own_page_js(windows: bool, dev: Option<&tauri::Url>) -> String {
    let app = if windows {
        "/^https?:$/.test(location.protocol) && location.host === 'tauri.localhost'"
    } else {
        "location.protocol === 'tauri:' && location.host === 'localhost'"
    };
    let own = match dev {
        Some(d) => format!("({app}) || location.origin === {}", Value::from(d.origin().ascii_serialization())),
        None => app.to_string(),
    };
    let label = "(((window.__TAURI_INTERNALS__ || {}).metadata || {}).currentWindow || {}).label";
    // WebView2 runs startup scripts in frames too, where the page may be anyone's.
    format!("window === window.top && !/^x/.test({label} || '') && ({own})")
}

/// What a `ridesync://` request carries in its `Ride-Key` header. A window's
/// label and address do not tell its own requests from those of a page framed
/// in it, so only the shim is given this.
fn sync_key() -> &'static str {
    static KEY: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        let mut key = [0u8; 16];
        getrandom::fill(&mut key).expect("the system gives no random numbers");
        key.iter().map(|b| format!("{b:02x}")).collect()
    });
    &KEY
}

/// Whether the page in `webview` may use the native bridges: the sync scheme
/// and the commands. Pages that are not Tauride's own (3500⌶ HTML, anything a
/// window has navigated to) may not, and neither may a window created for one.
fn trusted<R: Runtime>(app: &AppHandle<R>, label: &str, url: tauri::Result<tauri::Url>) -> bool {
    !win::shows_outside_page(label) && url.is_ok_and(|url| is_own_page(app, &url))
}

/// The files `ridefile://` serves: those a window has been pointed at, each
/// in the one form `ridefile_key` gives every spelling of its path.
#[derive(Default)]
struct RideFiles(std::sync::Mutex<std::collections::HashSet<PathBuf>>);

/// The file `path` names, however it is spelled (separators, case where the
/// file system ignores it, `.` and `..`, links). A file that does not exist
/// keeps its spelling.
fn ridefile_key(path: &str) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| PathBuf::from(path))
}

/// Tauride's own pages get the startup payload and the shim ahead of their
/// scripts, and every window the Rust-side handling in win.rs.
fn ride_plugin<R: Runtime>(dev: Option<&tauri::Url>) -> tauri::plugin::TauriPlugin<R> {
    // The key is a constant of the block, which only the shim in it can see.
    let script = format!(
        "if ({}) {{\nwindow.__RIDE__ = {};\nconst RIDE_SYNC_KEY = {};\n{}\n}}",
        own_page_js(cfg!(windows), dev), init_payload(), Value::from(sync_key()), SHIM
    );
    tauri::plugin::Builder::new("ride")
        .js_init_script(script)
        // Electron's did-finish-load: src/wm.js holds scripts meant for a new
        // window until its page has loaded.
        .on_page_load(|w, p| {
            if matches!(p.event(), tauri::webview::PageLoadEvent::Finished) {
                let _ = w.app_handle().emit("ride-page-load", json!({ "label": w.label() }));
            }
        })
        .on_window_ready(|w| win::watch(&w))
        .build()
}

/// The file a `ridefile://localhost/<path>` URI path names: percent-decoded,
/// and on Windows without the slash before a drive letter (`/C:/dir/f.html`).
fn ridefile_path(uri_path: &str, windows: bool) -> String {
    let path = percent_encoding::percent_decode_str(uri_path).decode_utf8_lossy().into_owned();
    match path.as_bytes() {
        [b'/', drive, b':', ..] if windows && drive.is_ascii_alphabetic() => path[1..].to_string(),
        _ => path,
    }
}

fn mime_of(path: &str) -> &'static str {
    match std::path::Path::new(path).extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("css") => "text/css",
        Some("js" | "mjs") => "text/javascript",
        Some("json") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// ridefile://localhost/<path>: the local files windows have been pointed at
/// with a file:// URL outside the app (3500⌶ writes its HTML to a file).
fn local_file(req: &Request<Vec<u8>>, allowed: impl Fn(&str) -> bool) -> Response<Vec<u8>> {
    let path = ridefile_path(req.uri().path(), cfg!(windows));
    if !allowed(&path) {
        return Response::builder().status(403).header("Content-Type", "text/plain").body(Vec::new()).unwrap();
    }
    match std::fs::read(&path) {
        Ok(bytes) => Response::builder().header("Content-Type", mime_of(&path)).body(bytes).unwrap(),
        Err(e) => Response::builder()
            .status(404)
            .header("Content-Type", "text/plain")
            .body(format!("{path}: {e}").into_bytes())
            .unwrap(),
    }
}

fn sync_args(req: &Request<Vec<u8>>) -> Value {
    if !req.body().is_empty() {
        return serde_json::from_slice(req.body()).unwrap_or(Value::Null);
    }
    req.uri()
        .query()
        .and_then(|q| q.split('&').find_map(|kv| kv.strip_prefix("a=")))
        .map(|a| percent_encoding::percent_decode_str(a).decode_utf8_lossy().into_owned())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null)
}

fn sync_dispatch<R: Runtime>(app: &AppHandle<R>, path: &str, args: &Value) -> sync::Result {
    let mut parts = path.trim_start_matches('/').splitn(2, '/');
    match (parts.next(), parts.next()) {
        (Some("fs"), Some(op)) => sync::fs_op(op, args),
        (Some("proc"), Some("execSync")) => proc::exec_sync(args),
        (Some("dialog"), Some("message")) => dialog::message(app, args),
        (Some("dialog"), Some("file")) => dialog::file(app, args),
        (Some("ridefile"), Some("allow")) => {
            let path = args.get("path").and_then(Value::as_str).ok_or_else(|| sync::err("EINVAL", "missing path"))?;
            app.state::<RideFiles>().0.lock().unwrap().insert(ridefile_key(path));
            Ok(Value::Null)
        }
        (Some("session"), Some("env")) => Ok(win::session_env(args.get("label").and_then(Value::as_str).unwrap_or(""))),
        (Some("theme"), Some("source")) => {
            if let Some(s) = args.get("source").and_then(Value::as_str) {
                theme::set_source(app, s);
            }
            Ok(Value::from(theme::source(app)))
        }
        (Some("theme"), Some("dark")) => Ok(Value::Bool(theme::dark(app))),
        (Some("theme"), Some("system")) => Ok(Value::Bool(theme::system_dark())),
        (Some("winstate"), Some("get")) => Ok(app.state::<winstate::WinState>().get()),
        (Some("winstate"), Some("set")) => {
            let key = args.get("key").and_then(Value::as_str).ok_or_else(|| sync::err("EINVAL", "missing key"))?;
            app.state::<winstate::WinState>().set(key, args.get("value").cloned().unwrap_or(Value::Null));
            Ok(Value::Null)
        }
        _ => Err(sync::err("ENOSYS", format!("unknown sync op {path}"))),
    }
}

fn debug() -> bool {
    static DEBUG: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *DEBUG.get_or_init(|| std::env::var_os("RIDE_TAURI_DEBUG").is_some())
}

/// The sync operation in progress and when it began, for the event loop watchdog.
static SYNC_OP: std::sync::Mutex<Option<(String, std::time::Instant)>> = std::sync::Mutex::new(None);

/// Reports on stderr when the event loop stops answering for two seconds or more,
/// with the sync operation in progress at the time, and how long the stall lasted.
fn watch_event_loop<R: Runtime>(app: AppHandle<R>) {
    use std::time::{Duration, Instant};
    std::thread::spawn(move || loop {
        let (tx, rx) = std::sync::mpsc::channel();
        let asked = Instant::now();
        if app.run_on_main_thread(move || { let _ = tx.send(()); }).is_err() {
            return;
        }
        if rx.recv_timeout(Duration::from_secs(2)).is_err() {
            let op = SYNC_OP.lock().unwrap().as_ref().map(|(p, t)| format!("{p} for {} ms", t.elapsed().as_millis()));
            eprintln!("[watchdog] event loop silent for 2 s; sync op: {}", op.as_deref().unwrap_or("none"));
            if rx.recv().is_err() {
                return;
            }
            eprintln!("[watchdog] event loop answered after {} ms", asked.elapsed().as_millis());
        }
        std::thread::sleep(Duration::from_millis(500));
    });
}

/// The `ridesync://` scheme handler: one synchronous operation per request,
/// for the shim of Tauride's own pages only.
fn ridesync<R: Runtime>(app: &AppHandle<R>, webview: &str, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    // A preflight comes without the key and runs nothing.
    let keyed = req.method() == tauri::http::Method::OPTIONS
        || req.headers().get("Ride-Key").is_some_and(|key| key.as_bytes() == sync_key().as_bytes());
    if !keyed || !app.get_webview_window(webview).is_some_and(|w| trusted(app, webview, w.url())) {
        return Response::builder().status(403).header("Content-Type", "text/plain").body(Vec::new()).unwrap();
    }
    if !debug() {
        return ridesync_serve(app, req);
    }
    let path = format!("{} {}", req.method(), req.uri().path());
    let start = std::time::Instant::now();
    eprintln!("[sync] > {path}");
    *SYNC_OP.lock().unwrap() = Some((path.clone(), start));
    let response = ridesync_serve(app, req);
    *SYNC_OP.lock().unwrap() = None;
    eprintln!("[sync] < {path} {} ms", start.elapsed().as_millis());
    response
}

fn ridesync_serve<R: Runtime>(app: &AppHandle<R>, req: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    // On Windows the scheme is http://ridesync.localhost, cross-origin
    // to the page, so a JSON POST is preflighted.
    if req.method() == tauri::http::Method::OPTIONS {
        return Response::builder()
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Allow-Methods", "GET, POST")
            .header("Access-Control-Allow-Headers", "Content-Type, Ride-Key")
            .body(Vec::new())
            .unwrap();
    }
    let body = match sync_dispatch(app, req.uri().path(), &sync_args(req)) {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "err": e }),
    };
    Response::builder()
        .header("Content-Type", "application/json")
        .header("Access-Control-Allow-Origin", "*")
        .body(serde_json::to_vec(&body).unwrap())
        .unwrap()
}

pub fn run() {
    let context = tauri::generate_context!();
    let commands: Box<dyn Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync> = Box::new(tauri::generate_handler![
        fonts::list_apl_fonts,
        #[cfg(feature = "ui-tests")]
        ui_test_window_state,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_keys,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_cancel_file_dialog,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_answer_message,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_move_to,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_click,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_drag,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_frame,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_menu_command,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_spread,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_save_state,
        #[cfg(feature = "ui-tests")]
        ui_tests::ui_test_spawned_pids,
        log,
        #[cfg(windows)]
        find_bar,
        native_services::native_open,
        native_services::native_message,
        native_services::native_file,
        win::win_op,
        win::session_new,
        win::quit_all,
        net::net_connect,
        net::net_connect_tls,
        net::net_write,
        net::net_end,
        net::net_listen,
        net::net_close_server,
        proc::proc_spawn,
        proc::proc_kill,
        ssh::ssh_connect,
        ssh::ssh_exec,
        ssh::ssh_forward_out,
        ssh::ssh_forward_in,
        ssh::ssh_end,
        integration::agent_listen,
        integration::agent_close,
        integration::agent_send,
        transcript::transcript_append,
        transcript::transcript_status,
        winstate::save_win,
        menu::popup_menu,
        menu::set_app_menu,
        menu::update_inline_tracing_menu,
        menu::update_output_command_menu,
    ]);
    let builder = tauri::Builder::default();
    #[cfg(feature = "ui-tests")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    #[cfg(not(feature = "ui-tests"))]
    let builder = builder
        // One process for every session: starting Tauride again opens a new
        // session window in the running one, as with VS Code.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = win::open_session(&app, serde_json::Map::new()) {
                    eprintln!("tauride: cannot open a session window: {e}");
                }
            });
        }));
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(ride_plugin(context.config().build.dev_url.as_ref().filter(|_| tauri::is_dev())))
        .register_uri_scheme_protocol("ridefile", |ctx, req| {
            let files = ctx.app_handle().state::<RideFiles>();
            local_file(&req, |path| files.0.lock().unwrap().contains(&ridefile_key(path)))
        })
        .register_uri_scheme_protocol("ridesync", |ctx, req| ridesync(ctx.app_handle(), ctx.webview_label(), &req))
        .manage(RideFiles::default())
        .manage(winstate::WinState::load())
        .manage(net::Net::default())
        .manage(proc::Procs::new())
        .manage(ssh::Ssh::<tauri::Wry>::default())
        .manage(integration::Agent::default())
        .manage(transcript::Transcript::default())
        // Tauri counts a page served by a registered scheme as local and lets it
        // call the app's commands.
        .invoke_handler(move |invoke| {
            let webview = invoke.message.webview_ref();
            if !trusted(webview.app_handle(), webview.label(), webview.url()) {
                invoke.resolver.reject("not allowed from this page");
                return true;
            }
            commands(invoke)
        })
        .on_menu_event(|app, e| menu::on_event(app, e.id().as_ref()))
        .setup(|app| {
            #[cfg(feature = "ui-tests")]
            ui_tests::guard_parent(app.handle().clone());
            // GDK's Wayland backend reports a screen resolution of -1 when no
            // settings source supplies a text scale. WebKitGTK takes that as the
            // font DPI and divides it by 96 for the page zoom with no sign check,
            // so every page renders at a negative zoom.
            #[cfg(target_os = "linux")]
            if let Some(screen) = gtk::gdk::Screen::default() {
                if screen.resolution() < 0.0 {
                    screen.set_resolution(96.0);
                }
            }
            if debug() {
                watch_event_loop(app.handle().clone());
            }
            theme::init(app.handle());
            let main = win::session_window(app, "main")?;
            if winstate::devtools_requested(std::env::var("RIDE_DEVTOOLS").ok().as_deref()) {
                main.open_devtools();
            }
            // A signal ends the app without the quit prompt; exiting through
            // Tauri runs the exit handler that ends the spawned interpreters.
            #[cfg(unix)]
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    use tokio::signal::unix::{signal, SignalKind};
                    let (Ok(mut term), Ok(mut int), Ok(mut hup)) =
                        (signal(SignalKind::terminate()), signal(SignalKind::interrupt()), signal(SignalKind::hangup()))
                    else {
                        return;
                    };
                    tokio::select! {
                        _ = term.recv() => {}
                        _ = int.recv() => {}
                        _ = hup.recv() => {}
                    }
                    handle.exit(0);
                });
            }
            Ok(())
        })
        .build(context)
        .expect("error while building Tauride")
        .run(|_app, _event| {
            if let tauri::RunEvent::Exit = _event {
                proc::kill_all(_app);
                integration::cleanup_all(_app);
            }
            // Clicking the Dock icon with no session window open starts one.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                let any = _app.webview_windows().keys().any(|l| win::is_session_window(win::id_of(l)));
                if !any {
                    let app = _app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Err(e) = win::open_session(&app, serde_json::Map::new()) {
                            eprintln!("tauride: cannot open a session window: {e}");
                        }
                    });
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;
    use std::ffi::OsString;
    use tauri::test::{mock_app, MockRuntime};

    fn get(uri: &str) -> Request<Vec<u8>> {
        Request::builder().uri(uri).body(Vec::new()).unwrap()
    }

    fn header<'a>(r: &'a Response<Vec<u8>>, name: &str) -> &'a str {
        r.headers().get(name).unwrap().to_str().unwrap()
    }

    fn json_body(r: &Response<Vec<u8>>) -> Value {
        serde_json::from_slice(r.body()).unwrap()
    }

    #[test]
    fn ridefile_paths_are_percent_decoded() {
        assert_eq!(ridefile_path("/tmp/a%20b/%E2%8D%B3.html", false), "/tmp/a b/⍳.html");
        assert_eq!(ridefile_path("/tmp/100%25.txt", false), "/tmp/100%.txt");
        // Bytes that are not UTF-8 are replaced rather than rejected.
        assert_eq!(ridefile_path("/tmp/%FF", false), "/tmp/\u{FFFD}");
    }

    #[test]
    fn windows_ridefile_paths_lose_the_slash_before_a_drive() {
        assert_eq!(ridefile_path("/C:/Users/me/t.html", true), "C:/Users/me/t.html");
        assert_eq!(ridefile_path("/c%3A/dir/t.html", true), "c:/dir/t.html");
        assert_eq!(ridefile_path("/d:", true), "d:");
        // Only a drive letter and a colon: other paths are left alone.
        assert_eq!(ridefile_path("/Users/me/t.html", true), "/Users/me/t.html");
        assert_eq!(ridefile_path("/1:/x", true), "/1:/x");
        assert_eq!(ridefile_path("/C", true), "/C");
        assert_eq!(ridefile_path("", true), "");
        // Elsewhere `/C:/x` is an ordinary absolute path.
        assert_eq!(ridefile_path("/C:/x", false), "/C:/x");
    }

    #[test]
    fn mime_types_follow_the_extension_case_insensitively() {
        for (path, mime) in [
            ("a.html", "text/html; charset=utf-8"),
            ("a.HTM", "text/html; charset=utf-8"),
            ("a.css", "text/css"),
            ("a.js", "text/javascript"),
            ("a.mjs", "text/javascript"),
            ("a.json", "application/json"),
            ("a.svg", "image/svg+xml"),
            ("a.png", "image/png"),
            ("a.JPG", "image/jpeg"),
            ("a.jpeg", "image/jpeg"),
            ("a.gif", "image/gif"),
            ("a.woff2", "font/woff2"),
            ("a.woff", "font/woff"),
            ("a.ttf", "font/ttf"),
            ("a.txt", "text/plain; charset=utf-8"),
            ("a.dyalog", "application/octet-stream"),
            ("noextension", "application/octet-stream"),
            ("dir.html/file", "application/octet-stream"),
            (".html", "application/octet-stream"),
        ] {
            assert_eq!(mime_of(path), mime, "{path}");
        }
    }

    /// The ridefile URI for a local path, as the shim builds it.
    fn ridefile_uri(path: &str) -> String {
        let path = path.replace('\\', "/").replace(' ', "%20");
        if cfg!(windows) { format!("ridefile://localhost/{path}") } else { format!("ridefile://localhost{path}") }
    }

    #[test]
    fn local_file_serves_a_file_with_its_mime_type() {
        let d = TempDir::new("ridefile");
        std::fs::write(d.path().join("a b.html"), "<p>⍳</p>").unwrap();
        let r = local_file(&get(&ridefile_uri(&d.join("a b.html"))), |_| true);
        assert_eq!(r.status(), 200);
        assert_eq!(header(&r, "Content-Type"), "text/html; charset=utf-8");
        assert_eq!(r.body().as_slice(), "<p>⍳</p>".as_bytes());
    }

    /// `local_file` as the scheme handler calls it.
    fn served(app: &tauri::App<MockRuntime>, uri: &str) -> Response<Vec<u8>> {
        let files = app.state::<RideFiles>();
        local_file(&get(uri), |path| files.0.lock().unwrap().contains(&ridefile_key(path)))
    }

    #[test]
    fn local_file_serves_only_the_files_allowed_however_their_paths_are_spelled() {
        let d = TempDir::new("ridefile");
        let app = app_with_state(&d);
        app.manage(RideFiles::default());
        std::fs::create_dir(d.path().join("sub")).unwrap();
        // A name whose characters need escaping in a URL. Windows allows no `?` in one.
        let name = if cfg!(windows) { "shown #1.html" } else { "shown #1?.html" };
        std::fs::write(d.path().join(name), "shown").unwrap();
        std::fs::write(d.path().join("other.txt"), "other").unwrap();
        let shown = d.join(name);
        let encoded = |path: &str| ridefile_uri(path).replace('#', "%23").replace('?', "%3F");
        assert_eq!(served(&app, &encoded(&shown)).status(), 403, "nothing is served before it is allowed");
        // Allowed with one spelling of the path, asked for with others.
        let roundabout = format!("{}/sub/../{name}", d.path().display());
        dispatch(&app, "/ridefile/allow", json!({ "path": roundabout })).unwrap();
        let r = served(&app, &encoded(&shown));
        assert_eq!(r.status(), 200);
        assert_eq!(r.body().as_slice(), b"shown");
        assert_eq!(served(&app, &encoded(&roundabout)).status(), 200);
        #[cfg(windows)]
        {
            let mixed = format!("{}/{name}", d.path().display()).to_uppercase();
            assert_eq!(served(&app, &encoded(&mixed)).status(), 200, "{mixed}");
            dispatch(&app, "/ridefile/allow", json!({ "path": format!("{}/other.txt", d.path().display()) })).unwrap();
            assert_eq!(served(&app, &encoded(&d.join("other.txt").replace('/', "\\"))).status(), 200);
        }
        #[cfg(not(windows))]
        {
            let r = served(&app, &encoded(&d.join("other.txt")));
            assert_eq!(r.status(), 403);
            assert!(r.body().is_empty());
        }
        assert_eq!(dispatch(&app, "/ridefile/allow", json!({})).unwrap_err()["code"], json!("EINVAL"));
    }

    #[test]
    fn only_the_app_origin_and_the_dev_server_are_own_pages() {
        let url = |s: &str| tauri::Url::parse(s).unwrap();
        let dev = url("http://127.0.0.1:1430/");
        for (page, windows, own) in [
            ("tauri://localhost", false, true),
            ("tauri://localhost/dialog.html?appid=ride_1", false, true),
            ("ridefile://localhost/tmp/ib3500.html", false, false),
            ("ridesync://localhost/fs/readFile", false, false),
            ("tauri://elsewhere/index.html", false, false),
            ("http://tauri.localhost/index.html", false, false),
            ("https://example.com/", false, false),
            ("about:blank", false, false),
            ("http://tauri.localhost/index.html", true, true),
            ("https://tauri.localhost/", true, true),
            ("http://tauri.localhost:8080/", true, false),
            ("http://ridefile.localhost/C:/Temp/ib3500.html", true, false),
            ("http://ridesync.localhost/fs/readFile", true, false),
            ("tauri://localhost", true, false),
            ("tauri://localhost:8080/index.html", false, false),
        ] {
            assert_eq!(own_page(&url(page), windows, None), own, "{page} windows={windows}");
        }
        assert!(own_page(&url("http://127.0.0.1:1430/index.html?x"), false, Some(&dev)));
        assert!(!own_page(&url("http://127.0.0.1:1431/index.html"), false, Some(&dev)));
        assert!(!own_page(&url("http://localhost:1430/index.html"), false, Some(&dev)));
        assert!(!own_page(&url("http://127.0.0.1:1430/"), false, None));
    }

    #[cfg(unix)]
    #[test]
    fn the_config_directory_is_made_private_to_the_user() {
        use std::os::unix::fs::PermissionsExt;
        let d = TempDir::new("private");
        let dir = d.path().join("a").join("Ride-4.8");
        let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        private_dir(&dir);
        assert_eq!(mode(&dir), 0o700);
        // One that exists with wider permissions is narrowed.
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        private_dir(&dir);
        assert_eq!(mode(&dir), 0o700);
    }

    #[test]
    fn local_file_answers_404_naming_the_path() {
        let d = TempDir::new("ridefile");
        let r = local_file(&get(&ridefile_uri(&d.join("missing.html"))), |_| true);
        assert_eq!(r.status(), 404);
        assert_eq!(header(&r, "Content-Type"), "text/plain");
        let body = String::from_utf8(r.body().clone()).unwrap();
        assert!(body.contains("missing.html"), "{body}");
    }

    #[test]
    fn sync_args_prefer_the_body() {
        let r = Request::builder().uri("ridesync://localhost/fs/stat?a=%7B%22x%22%3A1%7D").body(br#"{"x":2}"#.to_vec()).unwrap();
        assert_eq!(sync_args(&r), json!({ "x": 2 }));
    }

    #[test]
    fn sync_args_read_the_query_without_a_body() {
        let r = get("ridesync://localhost/fs/stat?a=%7B%22path%22%3A%22%2Ftmp%2Fa%20b%22%7D");
        assert_eq!(sync_args(&r), json!({ "path": "/tmp/a b" }));
        // Other parameters may come first.
        let r = get("ridesync://localhost/x?t=1&a=%7B%22k%22%3A%22%E2%8D%B3%22%7D");
        assert_eq!(sync_args(&r), json!({ "k": "⍳" }));
    }

    #[test]
    fn sync_args_are_null_when_absent_or_malformed() {
        assert_eq!(sync_args(&get("ridesync://localhost/x")), Value::Null);
        assert_eq!(sync_args(&get("ridesync://localhost/x?b=1")), Value::Null);
        assert_eq!(sync_args(&get("ridesync://localhost/x?a=%7Bnot-json")), Value::Null);
        let r = Request::builder().uri("ridesync://localhost/x").body(b"not json".to_vec()).unwrap();
        assert_eq!(sync_args(&r), Value::Null);
    }

    fn app_with_state(d: &TempDir) -> tauri::App<MockRuntime> {
        let app = mock_app();
        app.manage(winstate::WinState::load_from(d.path().join("winstate.json")));
        app
    }

    fn dispatch(app: &tauri::App<MockRuntime>, path: &str, args: Value) -> sync::Result {
        sync_dispatch(app.handle(), path, &args)
    }

    #[test]
    fn dispatch_routes_fs_operations() {
        let d = TempDir::new("dispatch");
        let app = app_with_state(&d);
        let f = d.join("f");
        dispatch(&app, "/fs/writeFile", json!({ "path": f, "data": "hi" })).unwrap();
        assert_eq!(dispatch(&app, "/fs/readFile", json!({ "path": f })).unwrap(), json!("hi"));
        let e = dispatch(&app, "/fs/readFile", json!({ "path": d.join("none") })).unwrap_err();
        assert_eq!(e["code"], json!("ENOENT"));
        // The operation is everything after the first segment.
        assert_eq!(dispatch(&app, "/fs/a/b", json!({ "path": f })).unwrap_err()["code"], json!("ENOSYS"));
    }

    #[test]
    fn dispatch_routes_exec_sync() {
        let d = TempDir::new("dispatch");
        let app = app_with_state(&d);
        assert_eq!(dispatch(&app, "/proc/execSync", json!({ "cmd": "echo routed" })).unwrap().as_str().unwrap().trim(), "routed");
    }

    #[test]
    fn dispatch_rejects_unknown_operations() {
        let d = TempDir::new("dispatch");
        let app = app_with_state(&d);
        for path in ["/nope", "/", "", "/fs", "/proc/spawn", "/dialog/other", "/session", "/winstate/delete"] {
            let e = dispatch(&app, path, json!({})).unwrap_err();
            assert_eq!(e["code"], json!("ENOSYS"), "{path}");
            assert!(e["message"].as_str().unwrap().contains(path), "{path}");
        }
    }

    #[test]
    fn dispatch_serves_session_environment_by_label() {
        let d = TempDir::new("dispatch");
        let app = app_with_state(&d);
        assert_eq!(dispatch(&app, "/session/env", json!({ "label": "w-no-such-label" })).unwrap(), Value::Null);
        assert_eq!(dispatch(&app, "/session/env", json!({})).unwrap(), Value::Null);
    }

    #[test]
    fn dispatch_reads_and_writes_window_state() {
        let d = TempDir::new("dispatch");
        let app = app_with_state(&d);
        assert_eq!(dispatch(&app, "/winstate/get", json!({})).unwrap()["theme"], json!("light"));
        dispatch(&app, "/winstate/set", json!({ "key": "theme", "value": "dark" })).unwrap();
        assert_eq!(dispatch(&app, "/winstate/get", json!({})).unwrap()["theme"], json!("dark"));
        // A missing value stores null; a missing key is an error.
        dispatch(&app, "/winstate/set", json!({ "key": "extra" })).unwrap();
        assert_eq!(dispatch(&app, "/winstate/get", json!({})).unwrap()["extra"], Value::Null);
        let e = dispatch(&app, "/winstate/set", json!({ "value": 1 })).unwrap_err();
        assert_eq!(e["code"], json!("EINVAL"));
        let saved: Value = serde_json::from_slice(&std::fs::read(d.path().join("winstate.json")).unwrap()).unwrap();
        assert_eq!(saved["theme"], json!("dark"));
    }

    #[test]
    fn ridesync_answers_ok_and_err_envelopes() {
        let d = TempDir::new("ridesync");
        let app = app_with_state(&d);
        std::fs::write(d.path().join("f"), "contents").unwrap();
        let args = serde_json::to_string(&json!({ "path": d.join("f") })).unwrap();
        let query = percent_encoding::utf8_percent_encode(&args, percent_encoding::NON_ALPHANUMERIC);
        let r = ridesync_serve(app.handle(), &get(&format!("ridesync://localhost/fs/readFile?a={query}")));
        assert_eq!(r.status(), 200);
        assert_eq!(header(&r, "Content-Type"), "application/json");
        assert_eq!(header(&r, "Access-Control-Allow-Origin"), "*");
        assert_eq!(json_body(&r), json!({ "ok": "contents" }));

        let r = ridesync_serve(app.handle(), &get("ridesync://localhost/fs/readFile"));
        assert_eq!(json_body(&r)["err"]["code"], json!("EINVAL"));
        let r = ridesync_serve(app.handle(), &get("ridesync://localhost/unknown"));
        assert_eq!(json_body(&r)["err"]["code"], json!("ENOSYS"));
    }

    #[test]
    fn ridesync_refuses_a_caller_that_is_not_one_of_its_own_pages() {
        let d = TempDir::new("ridesync");
        let app = app_with_state(&d);
        let body = serde_json::to_vec(&json!({ "path": d.join("f"), "data": "x" })).unwrap();
        // Neither label has a window showing an app page.
        for label in ["x2", "main"] {
            let req = Request::builder().method("POST").uri("ridesync://localhost/fs/writeFile").body(body.clone()).unwrap();
            let r = ridesync(app.handle(), label, &req);
            assert_eq!(r.status(), 403, "{label}");
            assert!(r.body().is_empty());
        }
        assert!(!d.path().join("f").exists());
    }

    /// An app whose window `main` shows one of Tauride's own pages.
    fn app_with_own_window(d: &TempDir) -> tauri::App<MockRuntime> {
        let app = app_with_state(d);
        tauri::WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::App("index.html".into())).build().unwrap();
        app
    }

    #[test]
    fn ridesync_answers_an_own_page_only_with_the_key() {
        let d = TempDir::new("ridesync");
        let app = app_with_own_window(&d);
        let write = |key: Option<&str>| {
            let body = serde_json::to_vec(&json!({ "path": d.join("f"), "data": "x" })).unwrap();
            let mut req = Request::builder().method("POST").uri("ridesync://localhost/fs/writeFile");
            if let Some(key) = key {
                req = req.header("Ride-Key", key);
            }
            ridesync(app.handle(), "main", &req.body(body).unwrap())
        };
        for key in [None, Some(""), Some("wrong")] {
            let r = write(key);
            assert_eq!(r.status(), 403, "{key:?}");
            assert!(r.body().is_empty());
            assert!(!d.path().join("f").exists());
        }
        assert_eq!(json_body(&write(Some(sync_key()))), json!({ "ok": null }));
        assert!(d.path().join("f").exists());
    }

    #[test]
    fn the_key_is_long_and_not_in_what_pages_can_read() {
        assert!(sync_key().len() >= 32);
        assert_eq!(sync_key(), sync_key());
        assert!(!init_payload().to_string().contains(sync_key()));
    }

    #[test]
    fn the_shim_is_for_the_top_frame_only() {
        for windows in [false, true] {
            assert!(own_page_js(windows, None).starts_with("window === window.top && "), "windows={windows}");
        }
    }

    #[test]
    fn ridesync_takes_post_bodies() {
        let d = TempDir::new("ridesync");
        let app = app_with_state(&d);
        let body = serde_json::to_vec(&json!({ "path": d.join("f"), "data": "posted" })).unwrap();
        let req = Request::builder().method("POST").uri("ridesync://localhost/fs/writeFile").body(body).unwrap();
        assert_eq!(json_body(&ridesync_serve(app.handle(), &req)), json!({ "ok": null }));
        assert_eq!(std::fs::read_to_string(d.path().join("f")).unwrap(), "posted");
    }

    #[test]
    fn ridesync_answers_cors_preflights_without_running_anything() {
        let d = TempDir::new("ridesync");
        // A preflight does not carry the key; it asks whether the request may.
        let app = app_with_own_window(&d);
        let req = Request::builder().method("OPTIONS").uri("ridesync://localhost/fs/writeFile").body(Vec::new()).unwrap();
        let r = ridesync(app.handle(), "main", &req);
        assert_eq!(header(&r, "Access-Control-Allow-Origin"), "*");
        assert_eq!(header(&r, "Access-Control-Allow-Methods"), "GET, POST");
        assert_eq!(header(&r, "Access-Control-Allow-Headers"), "Content-Type, Ride-Key");
        assert!(r.body().is_empty());
    }

    #[test]
    fn data_dir_follows_the_platform_convention() {
        let env = |pairs: Vec<(&'static str, &'static str)>| {
            move |name: &str| pairs.iter().find(|(k, _)| *k == name).map(|(_, v)| OsString::from(v))
        };
        #[cfg(windows)]
        {
            assert_eq!(data_dir_in(env(vec![("APPDATA", r"C:\Users\me\AppData\Roaming")])), PathBuf::from(r"C:\Users\me\AppData\Roaming").join("Ride-4.8"));
            assert_eq!(data_dir_in(env(vec![])), std::env::temp_dir().join("Ride-4.8"));
        }
        #[cfg(not(windows))]
        {
            assert_eq!(data_dir_in(env(vec![("XDG_CONFIG_HOME", "/xdg"), ("HOME", "/home/me")])), PathBuf::from("/xdg/Ride-4.8"));
            assert_eq!(data_dir_in(env(vec![("HOME", "/home/me")])), PathBuf::from("/home/me/.config/Ride-4.8"));
            assert_eq!(data_dir_in(env(vec![])), std::env::temp_dir().join("Ride-4.8"));
        }
    }

    #[test]
    fn network_interfaces_group_addresses_by_name() {
        let interfaces = network_interfaces();
        let all: Vec<&Value> = interfaces.as_object().unwrap().values().flat_map(|v| v.as_array().unwrap()).collect();
        for entry in &all {
            let address: std::net::IpAddr = entry["address"].as_str().unwrap().parse().unwrap();
            assert_eq!(entry["family"], json!(if address.is_ipv4() { "IPv4" } else { "IPv6" }));
            assert_eq!(entry["internal"], json!(address.is_loopback()));
        }
        // Every host with networking has a loopback interface.
        assert!(all.iter().any(|e| e["internal"] == json!(true)));
    }
}
