//! winstate.json: theme and window geometry, ported from Electron RIDE's
//! main.js. A session window opens with the launch page's geometry,
//! switches to the main page's on the renderer's `save-win`, and saves its
//! outer position and content size (throttled to 2s) under whichever page it
//! shows. While the window is maximised, minimised or full screen, the geometry from
//! before is kept. With several session windows, the last one moved or resized is saved.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

pub struct WinState {
    /// Where the state is stored.
    path: PathBuf,
    db: Mutex<Value>,
    /// Per session window: whether it shows the launch page (the default).
    on_launch_page: Mutex<HashMap<String, bool>>,
    /// Per session window: the details of its launch page, once the page has reported them.
    details: Mutex<HashMap<String, Details>>,
    save_pending: Mutex<HashSet<String>>,
}

/// The launch page reports that it shows or hides its details before the window
/// gets the width that goes with that.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Details {
    shown: bool,
    /// The normal physical width before the change, until the window has another one.
    old_width: Option<u32>,
}

/// Whether a window has its normal size.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Spread {
    Normal,
    Maximized,
    /// Windows moves a minimised window off the screen and gives it no size.
    Minimized,
    Fullscreen,
}

fn spread<R: Runtime>(w: &WebviewWindow<R>) -> Spread {
    if w.is_minimized().unwrap_or(false) {
        Spread::Minimized
    } else if w.is_fullscreen().unwrap_or(false) {
        Spread::Fullscreen
    } else if w.is_maximized().unwrap_or(false) && fills_screen(w) {
        Spread::Maximized
    } else {
        Spread::Normal
    }
}

/// macOS also calls a window maximised while its size is pinned, as `src/wm.js` does to resize it.
#[cfg(target_os = "macos")]
fn fills_screen<R: Runtime>(w: &WebviewWindow<R>) -> bool {
    let (Ok(size), Ok(Some(monitor))) = (w.outer_size(), w.current_monitor()) else { return true };
    let area = monitor.work_area().size;
    size.width.abs_diff(area.width) <= 2 && size.height.abs_diff(area.height) <= 2
}

#[cfg(not(target_os = "macos"))]
fn fills_screen<R: Runtime>(_: &WebviewWindow<R>) -> bool {
    true
}

/// Whether the window of `page` was left maximised.
pub fn was_maximized<R: Runtime>(app: &AppHandle<R>, page: &str) -> bool {
    app.state::<WinState>().get()[page].get("maximized").and_then(Value::as_bool).unwrap_or(false)
}

/// The key of the launch page's width with its details shown or hidden.
fn launch_width_key(expanded: bool) -> &'static str {
    if expanded { "expandedWidth" } else { "width" }
}

fn file() -> PathBuf {
    let name = std::env::var("RIDE_CONF").unwrap_or_else(|_| "winstate".into());
    crate::user_data_dir().join(format!("{name}.json"))
}

/// Fills in missing defaults, also for a page that was saved without a size, as its place is not
/// one on the screen either. Whether DevTools are open is not window state:
/// a stored `devTools` key is dropped so it cannot reopen them at launch.
fn normalise(mut db: Value) -> Value {
    if let Some(o) = db.as_object_mut() {
        o.remove("devTools");
    }
    if db.get("theme").is_none() {
        db["theme"] = json!("light");
    }
    for page in ["launchWin", "mainWin"] {
        let Some(win) = db.get_mut(page).and_then(Value::as_object_mut) else { continue };
        let bad = |x: Option<&Value>| x.and_then(Value::as_f64).is_some_and(|x| x < 1.0);
        if !["width", "expandedWidth", "height"].iter().any(|k| bad(win.get(*k))) {
            continue;
        }
        let defaults = if page == "launchWin" {
            [("width", 400), ("expandedWidth", 900), ("height", 400)].as_slice()
        } else {
            [("width", 800), ("height", 600)].as_slice()
        };
        for (k, x) in defaults {
            if bad(win.get(*k)) {
                win.insert((*k).into(), json!(x));
            }
        }
        win.remove("x");
        win.remove("y");
    }
    if db.get("launchWin").is_none() {
        db["launchWin"] = json!({ "expandedWidth": 900, "width": 400, "height": 400, "expanded": false });
    }
    if db.get("mainWin").is_none() {
        db["mainWin"] = json!({ "width": 800, "height": 600 });
    }
    db
}

/// DevTools open on the main window at launch only when `RIDE_DEVTOOLS=1`.
pub fn devtools_requested(value: Option<&str>) -> bool {
    value == Some("1")
}

impl WinState {
    pub fn load() -> Self {
        Self::load_from(file())
    }

    /// The state stored at `path`; a missing, unreadable or non-object file
    /// gives the defaults.
    pub(crate) fn load_from(path: PathBuf) -> Self {
        let db = normalise(
            std::fs::read_to_string(&path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .filter(Value::is_object)
                .unwrap_or_else(|| json!({})),
        );
        WinState { path, db: Mutex::new(db), on_launch_page: Mutex::default(), details: Mutex::default(), save_pending: Mutex::default() }
    }

    pub fn get(&self) -> Value {
        self.db.lock().unwrap().clone()
    }

    pub fn set(&self, key: &str, value: Value) {
        self.db.lock().unwrap()[key] = value;
        self.write();
    }

    fn write(&self) {
        let db = self.db.lock().unwrap();
        if let Err(e) = std::fs::write(&self.path, serde_json::to_vec(&*db).unwrap()) {
            eprintln!("ride: cannot save {}: {e}", self.path.display());
        }
    }
}

/// A monitor's work area, as (x, y, width, height) in logical pixels.
type Area = (f64, f64, f64, f64);

/// Saved geometry for `page`: (position, width, height). The position is the
/// window's outer (frame) position and the size its content size, the units
/// of `WebviewWindowBuilder::position` and `inner_size`. A position that is
/// now mostly off every monitor is dropped and the size clamped to the
/// primary monitor.
pub fn restore<R: Runtime>(app: &AppHandle<R>, page: &str) -> (Option<(f64, f64)>, f64, f64) {
    let db = app.state::<WinState>().get();
    let area = |m: &tauri::Monitor| {
        let s = m.scale_factor();
        let a = m.work_area();
        (a.position.x as f64 / s, a.position.y as f64 / s, a.size.width as f64 / s, a.size.height as f64 / s)
    };
    let primary = app.primary_monitor().ok().flatten().map(|m| area(&m));
    let mut areas: Vec<Area> = primary.into_iter().collect();
    for m in app.available_monitors().unwrap_or_default() {
        let a = area(&m);
        if Some(a) != primary {
            areas.push(a);
        }
    }
    fit_geometry(&db, page, &areas)
}

/// `restore` for known work areas, the primary monitor's first.
fn fit_geometry(db: &Value, page: &str, areas: &[Area]) -> (Option<(f64, f64)>, f64, f64) {
    let p = &db[page];
    let num = |k: &str| p.get(k).and_then(Value::as_f64);
    let mut width = num("width").unwrap_or(800.0);
    let height = num("height").unwrap_or(600.0);
    if page == "launchWin" && p.get("expanded").and_then(Value::as_bool).unwrap_or(false) {
        width = num("expandedWidth").unwrap_or(width);
    }
    let pos = num("x").zip(num("y"));
    match (pos, areas.first()) {
        (Some((x, y)), Some(&(_, _, pw, ph))) => {
            // Monitors do not overlap, so the visible parts add up.
            let visible: f64 = areas
                .iter()
                .map(|&(bx, by, bw, bh)| {
                    let vw = ((x + width).min(bx + bw) - x.max(bx)).max(0.0);
                    let vh = ((y + height).min(by + bh) - y.max(by)).max(0.0);
                    vw * vh
                })
                .sum();
            if width * height > 2.0 * visible {
                (None, width.min(pw), height.min(ph))
            } else {
                (Some((x, y)), width, height)
            }
        }
        (pos, _) => (pos, width, height),
    }
}

pub fn apply<R: Runtime>(w: &WebviewWindow<R>, geometry: (Option<(f64, f64)>, f64, f64)) {
    let (pos, width, height) = geometry;
    let _ = w.set_size(tauri::LogicalSize::new(width, height));
    if let Some((x, y)) = pos {
        let _ = w.set_position(tauri::LogicalPosition::new(x, y));
    }
}

pub fn save_now<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let Some(w) = app.get_webview_window(label) else { return };
    let ws = app.state::<WinState>();
    let on_launch = *ws.on_launch_page.lock().unwrap().get(label).unwrap_or(&true);
    let page = if on_launch { "launchWin" } else { "mainWin" };
    // The outer position, as `apply` and the window builder set it; the
    // content size, as they set that. Window queries wait for the main
    // thread, which can itself be waiting for `db`, so they are all made
    // before `db` is locked.
    let (Ok(scale), Ok(pos), Ok(size)) = (w.scale_factor(), w.outer_position(), w.inner_size()) else { return };
    match spread(&w) {
        Spread::Normal => {}
        Spread::Maximized => {
            {
                let mut db = ws.db.lock().unwrap();
                if !db[page].is_object() {
                    db[page] = json!({});
                }
                db[page]["maximized"] = json!(true);
            }
            ws.write();
            return;
        }
        Spread::Minimized | Spread::Fullscreen => return,
    }
    let details = ws.details.lock().unwrap().get_mut(label).map(|d| {
        if d.old_width != Some(size.width) {
            d.old_width = None;
        }
        *d
    });
    let pos = pos.to_logical::<f64>(scale);
    let size = size.to_logical::<f64>(scale);
    {
        let mut db = ws.db.lock().unwrap();
        // The stored state can be that of another window.
        let expanded = details.map_or_else(
            || db["launchWin"].get("expanded").and_then(Value::as_bool).unwrap_or(false),
            |d| d.shown,
        );
        let resizing = on_launch && details.is_some_and(|d| d.old_width.is_some());
        if !db[page].is_object() {
            db[page] = json!({});
        }
        let win = &mut db[page];
        win["x"] = json!(pos.x);
        win["y"] = json!(pos.y);
        if !resizing {
            win[launch_width_key(on_launch && expanded)] = json!(size.width);
        }
        win["height"] = json!(size.height);
        win["maximized"] = json!(false);
    }
    ws.write();
}

/// Moves and resizes save at most every two seconds.
pub fn schedule_save<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let ws = app.state::<WinState>();
    if !ws.save_pending.lock().unwrap().insert(label.to_owned()) {
        return;
    }
    let app = app.clone();
    let label = label.to_owned();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        app.state::<WinState>().save_pending.lock().unwrap().remove(&label);
        save_now(&app, &label);
    });
}

/// The renderer's ipcRenderer.send('save-win', onLaunch): save, and on a
/// switch between the launch page and a session restore the main page's
/// geometry, as main.js did. `expanded` says whether the launch page shows its
/// details, and comes before the window is resized for that.
#[tauri::command]
pub fn save_win<R: Runtime>(app: AppHandle<R>, window: WebviewWindow<R>, on_launch: bool, expanded: Option<bool>) {
    let label = window.label().to_owned();
    let ws = app.state::<WinState>();
    if let Some(shown) = expanded {
        // Asked for before `details` is locked, like the queries of `save_now`.
        let width = window.inner_size().ok().map(|s| s.width);
        let is_normal = spread(&window) == Spread::Normal;
        let scale = window.scale_factor().unwrap_or(1.0);
        let stored = ws.get()["launchWin"].clone();
        let mut details = ws.details.lock().unwrap();
        let before = details.get(&label).copied();
        if before.map(|d| d.shown) != Some(shown) {
            // The first report is of the state that the window opened with.
            let old_width = before.and_then(|d| if is_normal {
                width
            } else {
                // What the window goes back to.
                stored.get(launch_width_key(d.shown)).and_then(Value::as_f64).map(|x| (x * scale).round() as u32)
            });
            details.insert(label.clone(), Details { shown, old_width });
        }
    }
    schedule_save(&app, &label);
    let was = ws.on_launch_page.lock().unwrap().insert(label, on_launch).unwrap_or(true);
    if was != on_launch {
        let maximized = was_maximized(&app, "mainWin");
        if !maximized && spread(&window) == Spread::Maximized {
            let _ = window.unmaximize();
        }
        apply(&window, restore(&app, "mainWin"));
        if maximized {
            let _ = window.maximize();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalise_drops_saved_devtools_flag() {
        let db = normalise(json!({ "devTools": true, "theme": "dark" }));
        assert!(db.get("devTools").is_none());
        assert_eq!(db["theme"], json!("dark"));
    }

    #[test]
    fn normalise_fills_defaults() {
        let db = normalise(json!({}));
        assert_eq!(db["theme"], json!("light"));
        assert!(db["launchWin"].is_object());
        assert!(db["mainWin"].is_object());
    }

    #[test]
    fn devtools_open_only_on_request() {
        assert!(devtools_requested(Some("1")));
        assert!(!devtools_requested(Some("0")));
        assert!(!devtools_requested(Some("")));
        assert!(!devtools_requested(None));
    }

    use crate::testutil::TempDir;
    use tauri::test::{mock_app, MockRuntime};
    use tauri::WebviewWindowBuilder;

    const SCREEN: &[Area] = &[(0.0, 0.0, 1000.0, 800.0)];

    #[test]
    fn geometry_defaults_without_saved_state() {
        assert_eq!(fit_geometry(&json!({}), "mainWin", &[]), (None, 800.0, 600.0));
        assert_eq!(fit_geometry(&normalise(json!({})), "launchWin", &[]), (None, 400.0, 400.0));
        assert_eq!(fit_geometry(&normalise(json!({})), "mainWin", SCREEN), (None, 800.0, 600.0));
    }

    #[test]
    fn the_launch_window_uses_its_expanded_width_only_while_expanded() {
        let db = |expanded| json!({ "launchWin": { "width": 400, "expandedWidth": 900, "height": 300, "expanded": expanded } });
        assert_eq!(fit_geometry(&db(true), "launchWin", &[]), (None, 900.0, 300.0));
        assert_eq!(fit_geometry(&db(false), "launchWin", &[]), (None, 400.0, 300.0));
        // Expansion is the launch page's; the main page ignores it.
        let main = json!({ "mainWin": { "width": 700, "height": 500, "expanded": true, "expandedWidth": 900 } });
        assert_eq!(fit_geometry(&main, "mainWin", &[]), (None, 700.0, 500.0));
        // Expanded without a stored expanded width keeps the plain one.
        let partial = json!({ "launchWin": { "width": 400, "height": 300, "expanded": true } });
        assert_eq!(fit_geometry(&partial, "launchWin", &[]), (None, 400.0, 300.0));
    }

    #[test]
    fn a_position_on_screen_is_kept() {
        let db = json!({ "mainWin": { "x": 100, "y": 50, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", SCREEN), (Some((100.0, 50.0)), 400.0, 300.0));
        // Without a screen to check against the saved position stands.
        assert_eq!(fit_geometry(&db, "mainWin", &[]), (Some((100.0, 50.0)), 400.0, 300.0));
    }

    #[test]
    fn a_window_half_on_screen_is_kept() {
        // Exactly half visible is not "mostly off screen".
        let db = json!({ "mainWin": { "x": 800, "y": 0, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", SCREEN), (Some((800.0, 0.0)), 400.0, 300.0));
    }

    #[test]
    fn a_window_mostly_off_screen_loses_its_position() {
        let db = json!({ "mainWin": { "x": 900, "y": 0, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", SCREEN), (None, 400.0, 300.0));
        let above = json!({ "mainWin": { "x": 0, "y": -250, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&above, "mainWin", SCREEN), (None, 400.0, 300.0));
        let gone = json!({ "mainWin": { "x": 5000, "y": 5000, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&gone, "mainWin", SCREEN), (None, 400.0, 300.0));
    }

    #[test]
    fn an_unseen_window_is_clamped_to_the_screen() {
        let db = json!({ "mainWin": { "x": 5000, "y": 0, "width": 3000, "height": 2000 } });
        assert_eq!(fit_geometry(&db, "mainWin", SCREEN), (None, 1000.0, 800.0));
    }

    #[test]
    fn a_secondary_screen_with_a_negative_origin_counts() {
        let left: &[Area] = &[(-1000.0, 0.0, 1000.0, 800.0)];
        let db = json!({ "mainWin": { "x": -900, "y": 10, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", left), (Some((-900.0, 10.0)), 400.0, 300.0));
    }

    const TWO: &[Area] = &[(0.0, 0.0, 1000.0, 800.0), (1000.0, 0.0, 1000.0, 800.0)];

    #[test]
    fn a_window_on_a_secondary_monitor_keeps_its_position() {
        let db = json!({ "mainWin": { "x": 1200, "y": 100, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", TWO), (Some((1200.0, 100.0)), 400.0, 300.0));
        // A monitor left of the primary.
        let left: &[Area] = &[(0.0, 0.0, 1000.0, 800.0), (-1000.0, -200.0, 1000.0, 800.0)];
        let db = json!({ "mainWin": { "x": -800, "y": -150, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", left), (Some((-800.0, -150.0)), 400.0, 300.0));
    }

    #[test]
    fn a_window_across_two_monitors_counts_both_parts() {
        // A third visible in all, most of it below both monitors.
        let db = json!({ "mainWin": { "x": 900, "y": 700, "width": 300, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", TWO), (None, 300.0, 300.0));
        // A third on each monitor: neither alone holds half, both together do.
        let db = json!({ "mainWin": { "x": 850, "y": 600, "width": 300, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", TWO), (Some((850.0, 600.0)), 300.0, 300.0));
    }

    #[test]
    fn a_window_off_every_monitor_is_clamped_to_the_primary() {
        let big: &[Area] = &[(0.0, 0.0, 1000.0, 800.0), (1000.0, 0.0, 3000.0, 2000.0)];
        let db = json!({ "mainWin": { "x": 9000, "y": 0, "width": 2500, "height": 1500 } });
        assert_eq!(fit_geometry(&db, "mainWin", big), (None, 1000.0, 800.0));
    }

    #[test]
    fn a_position_needs_both_coordinates() {
        let db = json!({ "mainWin": { "x": 100, "width": 400, "height": 300 } });
        assert_eq!(fit_geometry(&db, "mainWin", SCREEN), (None, 400.0, 300.0));
    }

    fn state_at(d: &TempDir) -> WinState {
        WinState::load_from(d.path().join("winstate.json"))
    }

    #[test]
    fn missing_or_unusable_state_files_give_the_defaults() {
        let d = TempDir::new("winstate");
        let missing = state_at(&d).get();
        assert_eq!(missing, normalise(json!({})));
        for content in ["", "not json", "[1,2]", "\"text\"", "null"] {
            std::fs::write(d.path().join("winstate.json"), content).unwrap();
            assert_eq!(state_at(&d).get(), missing, "{content:?}");
        }
    }

    #[test]
    fn saved_state_is_loaded_and_normalised() {
        let d = TempDir::new("winstate");
        std::fs::write(
            d.path().join("winstate.json"),
            r#"{"theme":"dark","devTools":true,"mainWin":{"width":1,"height":2}}"#,
        ).unwrap();
        let db = state_at(&d).get();
        assert_eq!(db["theme"], json!("dark"));
        assert_eq!(db["mainWin"], json!({ "width": 1, "height": 2 }));
        assert!(db.get("devTools").is_none());
        assert!(db["launchWin"].is_object());
    }

    #[test]
    fn set_stores_the_value_and_rewrites_the_file() {
        let d = TempDir::new("winstate");
        let ws = state_at(&d);
        ws.set("theme", json!("dark"));
        ws.set("custom", json!({ "a": [1, 2] }));
        assert_eq!(ws.get()["custom"], json!({ "a": [1, 2] }));
        // A new process reading the file sees both.
        let reloaded = state_at(&d).get();
        assert_eq!(reloaded["theme"], json!("dark"));
        assert_eq!(reloaded["custom"], json!({ "a": [1, 2] }));
    }

    #[test]
    fn an_unwritable_state_file_does_not_lose_the_state_in_memory() {
        let d = TempDir::new("winstate");
        let ws = WinState::load_from(d.path().join("no/such/dir/winstate.json"));
        ws.set("theme", json!("dark"));
        assert_eq!(ws.get()["theme"], json!("dark"));
        assert!(!d.path().join("no").exists());
    }

    fn app_with_window(d: &TempDir, label: &str) -> (tauri::App<MockRuntime>, tauri::WebviewWindow<MockRuntime>) {
        let app = mock_app();
        app.manage(state_at(d));
        let w = WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App("index.html".into())).build().unwrap();
        (app, w)
    }

    fn saved(d: &TempDir) -> Value {
        serde_json::from_slice(&std::fs::read(d.path().join("winstate.json")).unwrap()).unwrap()
    }

    #[test]
    fn save_now_stores_a_launch_window_under_launch_win() {
        let d = TempDir::new("winstate");
        let (app, _w) = app_with_window(&d, "main");
        save_now(app.handle(), "main");
        let db = saved(&d);
        // The mock window is 0x0 at the origin.
        let launch = &db["launchWin"];
        assert_eq!((launch["x"].clone(), launch["y"].clone()), (json!(0.0), json!(0.0)));
        assert_eq!((launch["width"].clone(), launch["height"].clone()), (json!(0.0), json!(0.0)));
        assert_eq!(launch["maximized"], json!(false));
        assert_eq!(db["mainWin"], json!({ "width": 800, "height": 600 }), "the main page's state is untouched");
    }

    #[test]
    fn save_now_stores_an_expanded_launch_window_as_expanded_width() {
        let d = TempDir::new("winstate");
        let (app, _w) = app_with_window(&d, "main");
        app.state::<WinState>().set("launchWin", json!({ "width": 400, "expandedWidth": 900, "height": 400, "expanded": true }));
        save_now(app.handle(), "main");
        let launch = &saved(&d)["launchWin"];
        assert_eq!(launch["width"], json!(400), "the plain width is kept while expanded");
        assert_eq!(launch["expandedWidth"], json!(0.0));
    }

    #[test]
    fn a_page_that_was_saved_without_a_size_gets_the_default_one() {
        let db = normalise(json!({
            "launchWin": { "width": 0.0, "expandedWidth": 950.0, "height": 0.0, "x": -26713.0, "y": -26713.0, "expanded": false, "maximized": true },
            "mainWin": { "width": 0, "height": 0, "x": -32000, "y": -32000 },
        }));
        assert_eq!(db["launchWin"], json!({ "width": 400, "expandedWidth": 950.0, "height": 400, "expanded": false, "maximized": true }));
        assert_eq!(db["mainWin"], json!({ "width": 800, "height": 600 }));
        let good = json!({ "width": 820.0, "height": 610.0, "x": -300.0, "y": 20.0 });
        assert_eq!(normalise(json!({ "mainWin": good.clone() }))["mainWin"], good);
    }

    fn details(app: &tauri::App<MockRuntime>, label: &str) -> Option<Details> {
        app.state::<WinState>().details.lock().unwrap().get(label).copied()
    }

    #[test]
    fn a_save_before_the_window_follows_its_details_keeps_both_widths() {
        let d = TempDir::new("winstate");
        let (app, w) = app_with_window(&d, "main");
        save_win(app.handle().clone(), w.clone(), true, Some(true));
        assert_eq!(details(&app, "main"), Some(Details { shown: true, old_width: None }));
        save_win(app.handle().clone(), w, true, Some(false));
        // The mock window stays 0 wide, as if it had not been resized yet.
        assert_eq!(details(&app, "main"), Some(Details { shown: false, old_width: Some(0) }));
        save_now(app.handle(), "main");
        let launch = saved(&d)["launchWin"].clone();
        assert_eq!((launch["width"].clone(), launch["expandedWidth"].clone()), (json!(400), json!(900)));
        assert_eq!(launch["height"], json!(0.0), "the rest is saved");
        wait_for_saves(&app, &d);
    }

    #[test]
    fn a_save_after_the_window_has_followed_its_details_stores_the_width() {
        let d = TempDir::new("winstate");
        let (app, _w) = app_with_window(&d, "main");
        app.state::<WinState>().details.lock().unwrap().insert("main".into(), Details { shown: false, old_width: Some(900) });
        save_now(app.handle(), "main");
        let launch = saved(&d)["launchWin"].clone();
        assert_eq!((launch["width"].clone(), launch["expandedWidth"].clone()), (json!(0.0), json!(900)));
        assert_eq!(details(&app, "main"), Some(Details { shown: false, old_width: None }));
    }

    #[test]
    fn the_details_of_another_window_do_not_matter() {
        let d = TempDir::new("winstate");
        let (app, w) = app_with_window(&d, "main");
        save_win(app.handle().clone(), w, true, Some(false));
        app.state::<WinState>().set("launchWin", json!({ "width": 400, "expandedWidth": 900, "height": 400, "expanded": true }));
        save_now(app.handle(), "main");
        let launch = saved(&d)["launchWin"].clone();
        assert_eq!((launch["width"].clone(), launch["expandedWidth"].clone()), (json!(0.0), json!(900)));
        wait_for_saves(&app, &d);
    }

    #[test]
    fn save_now_stores_a_session_page_under_main_win() {
        let d = TempDir::new("winstate");
        let (app, _w) = app_with_window(&d, "main");
        app.state::<WinState>().on_launch_page.lock().unwrap().insert("main".into(), false);
        save_now(app.handle(), "main");
        let db = saved(&d);
        assert_eq!(db["mainWin"]["width"], json!(0.0));
        assert_eq!(db["launchWin"]["width"], json!(400));
    }

    #[test]
    fn save_now_for_an_unknown_window_does_nothing() {
        let d = TempDir::new("winstate");
        let (app, _w) = app_with_window(&d, "main");
        save_now(app.handle(), "w9");
        assert!(!d.path().join("winstate.json").exists());
    }

    #[test]
    fn save_now_recreates_a_page_entry_that_is_not_an_object() {
        let d = TempDir::new("winstate");
        let (app, _w) = app_with_window(&d, "main");
        app.state::<WinState>().set("launchWin", json!(null));
        save_now(app.handle(), "main");
        assert_eq!(saved(&d)["launchWin"]["height"], json!(0.0));
    }

    #[test]
    fn schedule_save_queues_one_save_per_window() {
        let d = TempDir::new("winstate");
        let (app, _w) = app_with_window(&d, "main");
        schedule_save(app.handle(), "main");
        schedule_save(app.handle(), "main");
        schedule_save(app.handle(), "w1000001");
        let pending = app.state::<WinState>().save_pending.lock().unwrap().clone();
        assert_eq!(pending, HashSet::from(["main".to_string(), "w1000001".to_string()]));
        wait_for_saves(&app, &d);
        assert_eq!(saved(&d)["launchWin"]["height"], json!(0.0), "the window saved once");
    }

    /// Returns once every scheduled save has run, so that none outlives the
    /// test's directory.
    fn wait_for_saves(app: &tauri::App<MockRuntime>, d: &TempDir) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        let ws = app.state::<WinState>();
        while !ws.save_pending.lock().unwrap().is_empty() || !d.path().join("winstate.json").exists() {
            assert!(std::time::Instant::now() < deadline, "the scheduled save never ran");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    #[test]
    fn save_win_for_the_page_already_shown_only_schedules_a_save() {
        let d = TempDir::new("winstate");
        let (app, w) = app_with_window(&d, "main");
        // The launch page is the default; no switch, so no geometry restore.
        save_win(app.handle().clone(), w, true, None);
        let ws = app.state::<WinState>();
        assert_eq!(ws.on_launch_page.lock().unwrap().get("main"), Some(&true));
        assert!(ws.save_pending.lock().unwrap().contains("main"));
        wait_for_saves(&app, &d);
    }
}
