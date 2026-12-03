//! Native popup menus for the shim's Menu.popup() (RIDE's context menu).
//! Clicks come back to the webview as `ride-menu` events carrying the item
//! id; the shim runs the item's click handler or Electron role.

use serde::Deserialize;
use tauri::menu::{CheckMenuItemBuilder, IsMenuItem, Menu, MenuItemBuilder, MenuItemKind, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{Emitter, Manager, Runtime, WebviewWindow};

#[derive(Deserialize)]
pub struct Item {
    id: String,
    #[serde(default)]
    label: String,
    /// "normal", "checkbox" or "separator".
    kind: String,
    #[serde(default)]
    checked: bool,
    #[serde(default = "yes")]
    enabled: bool,
    submenu: Option<Vec<Item>>,
    /// Electron accelerator, e.g. "Ctrl+C"; dropped if muda cannot parse it.
    accelerator: Option<String>,
    /// Electron role, honoured by the application menu only.
    role: Option<String>,
}

fn yes() -> bool {
    true
}

type Built<R> = Box<dyn IsMenuItem<R>>;

/// The system's own item for an Electron role, so macOS gets its standard
/// behaviour (Hide, clipboard, full screen) rather than a webview round trip.
fn predefined<R: Runtime, M: Manager<R>>(m: &M, role: Option<&str>) -> tauri::Result<Option<Built<R>>> {
    Ok(Some(match role {
        Some("hide") => Box::new(PredefinedMenuItem::hide(m, None)?),
        Some("hideothers") => Box::new(PredefinedMenuItem::hide_others(m, None)?),
        Some("unhide") => Box::new(PredefinedMenuItem::show_all(m, None)?),
        Some("togglefullscreen") => Box::new(PredefinedMenuItem::fullscreen(m, None)?),
        Some("cut") => Box::new(PredefinedMenuItem::cut(m, None)?),
        Some("copy") => Box::new(PredefinedMenuItem::copy(m, None)?),
        Some("paste") => Box::new(PredefinedMenuItem::paste(m, None)?),
        _ => return Ok(None),
    }))
}

fn build<R: Runtime, M: Manager<R>>(m: &M, items: &[Item]) -> tauri::Result<Vec<Built<R>>> {
    items
        .iter()
        .map(|it| -> tauri::Result<Built<R>> {
            // Electron marks access keys with &, muda with &: the same.
            Ok(match (it.kind.as_str(), &it.submenu) {
                ("separator", _) => Box::new(PredefinedMenuItem::separator(m)?),
                (_, Some(sub)) => {
                    let children = build(m, sub)?;
                    let refs: Vec<&dyn IsMenuItem<R>> = children.iter().map(|c| c.as_ref()).collect();
                    let s: Submenu<R> = SubmenuBuilder::with_id(m, &it.id, &it.label).enabled(it.enabled).items(&refs).build()?;
                    Box::new(s)
                }
                ("checkbox", _) => {
                    let mk = |acc: Option<&str>| {
                        let mut b = CheckMenuItemBuilder::with_id(&it.id, &it.label).checked(it.checked).enabled(it.enabled);
                        if let Some(a) = acc {
                            b = b.accelerator(a);
                        }
                        b.build(m)
                    };
                    Box::new(mk(it.accelerator.as_deref()).or_else(|_| mk(None))?)
                }
                _ => {
                    if let Some(p) = predefined(m, it.role.as_deref())? {
                        return Ok(p);
                    }
                    let mk = |acc: Option<&str>| {
                        let mut b = MenuItemBuilder::with_id(&it.id, &it.label).enabled(it.enabled);
                        if let Some(a) = acc {
                            b = b.accelerator(a);
                        }
                        b.build(m)
                    };
                    Box::new(mk(it.accelerator.as_deref()).or_else(|_| mk(None))?)
                }
            })
        })
        .collect()
}

#[tauri::command]
pub fn popup_menu<R: Runtime>(window: WebviewWindow<R>, items: Vec<Item>) -> Result<(), String> {
    let built = build(&window, &items).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn IsMenuItem<R>> = built.iter().map(|c| c.as_ref()).collect();
    let menu = Menu::with_items(&window, &refs).map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

/// Electron's Menu.setApplicationMenu: the menu bar on macOS.
#[tauri::command]
pub fn set_app_menu<R: Runtime>(
    app: tauri::AppHandle<R>,
    window: WebviewWindow<R>,
    mut items: Vec<Item>,
) -> Result<(), String> {
    let Some(focused) = app.webview_windows().into_values()
        .find(|window| window.is_focused().unwrap_or(false)) else { return Ok(()); };
    if !owns_focused_window(window.label(), focused.label()) { return Ok(()); }
    let url = focused.url().map_err(|e| e.to_string())?;
    filter_edit_accelerators(&mut items, &url);
    let built = build(&app, &items).map_err(|e| e.to_string())?;
    let refs: Vec<&dyn IsMenuItem<R>> = built.iter().map(|c| c.as_ref()).collect();
    let menu = Menu::with_items(&app, &refs).map_err(|e| e.to_string())?;
    if !focused.is_focused().map_err(|e| e.to_string())? { return Ok(()); }
    app.set_menu(menu.clone()).map_err(|e| e.to_string())?;
    // macOS lists the open windows in its Window menu and adds its search
    // field to the Help menu. This must follow set_menu, which creates the
    // native menus.
    #[cfg(target_os = "macos")]
    for it in &items {
        if let Some(sub) = menu.get(&it.id).and_then(|k| k.as_submenu().cloned()) {
            match it.role.as_deref() {
                Some("window") => sub.set_as_windows_menu_for_nsapp().map_err(|e| e.to_string())?,
                Some("help") => sub.set_as_help_menu_for_nsapp().map_err(|e| e.to_string())?,
                _ => {}
            }
        }
    }
    Ok(())
}

fn restore_checkbox<R: Runtime>(items: Vec<MenuItemKind<R>>, id: &str) -> tauri::Result<bool> {
    for item in items {
        if item.id().as_ref() == id {
            if let Some(checkbox) = item.as_check_menuitem() {
                checkbox.set_checked(!checkbox.is_checked()?)?;
            }
            return Ok(true);
        }
        if let Some(submenu) = item.as_submenu() {
            if restore_checkbox(submenu.items()?, id)? { return Ok(true); }
        }
    }
    Ok(false)
}

/// The Integration level items are a radio group drawn as check items, which
/// toggle themselves when clicked. A clicked radio item is checked whatever it
/// was before; the session rebuilds the menu to uncheck the others.
const INTEGRATION_RADIO: &[&str] = &["AGN", "AGR", "AGF"];

fn check_radio<R: Runtime>(items: Vec<MenuItemKind<R>>, id: &str) -> tauri::Result<bool> {
    for item in items {
        if item.id().as_ref() == id {
            if let Some(checkbox) = item.as_check_menuitem() { checkbox.set_checked(true)?; }
            return Ok(true);
        }
        if let Some(submenu) = item.as_submenu() {
            if check_radio(submenu.items()?, id)? { return Ok(true); }
        }
    }
    Ok(false)
}

fn is_session_page(url: &tauri::Url) -> bool {
    matches!(url.path(), "" | "/" | "/index.html")
        && url.query_pairs().find(|(key, _)| key == "type")
            .map(|(_, value)| value == "editor").unwrap_or(true)
}

fn owns_focused_window(owner: &str, focused: &str) -> bool {
    let owner = crate::win::id_of(owner);
    let focused = crate::win::id_of(focused);
    crate::win::is_session_window(owner)
        && crate::win::session_of(owner) == crate::win::session_of(focused)
}

fn allow_edit_accelerator(command: &str, url: &tauri::Url) -> bool {
    is_session_page(url) || (command == "SC" && matches!(url.path(), "/about.html" | "/log.html"))
}

fn filter_edit_accelerators(items: &mut [Item], url: &tauri::Url) {
    for item in items {
        if let Some(command) = focused_edit_command(&item.id).or_else(|| session_menu_command(&item.id)) {
            if !allow_edit_accelerator(command, url) {
                item.enabled = false;
                item.accelerator = None;
            }
        }
        if let Some(children) = &mut item.submenu { filter_edit_accelerators(children, url); }
    }
}

fn focused_edit_command(id: &str) -> Option<&str> {
    if !id.starts_with("app:") { return None; }
    let command = id.rsplit(':').next()?;
    ["FX", "SI", "SC", "RP", "QCP", "TGC", "RD"].contains(&command).then_some(command)
}

/// The Integration menu's level radio items and Confirm Each Action.
const INTEGRATION_COMMANDS: &[&str] = &["AGN", "AGR", "AGF", "AGK"];
const INLINE_INSPECTIONS: &[&str] = &["ITL", "ITF", "ITR", "ITA", "ITRES", "ITPL", "ITPF", "ITPR", "ITPA"];
const OUTPUT_COMMANDS: &[&str] = &["BXQ", "BXH", "RWQ", "RWH"];
/// What greys with the output commands: those and the =SILEX items.
const OUTPUT_GREYED: &[&str] = &["BXQ", "BXH", "RWQ", "RWH", "SILEX"];

fn session_menu_command(id: &str) -> Option<&str> {
    if !id.starts_with("app:") { return None; }
    let command = id.rsplit(':').next()?;
    (["AGC", "AGO", "TTB", "IT"].contains(&command)
        || INLINE_INSPECTIONS.contains(&command) || OUTPUT_COMMANDS.contains(&command)
        || INTEGRATION_COMMANDS.contains(&command)).then_some(command)
}

/// A =SILEX menu item greys with the output commands, but its click stays
/// with the window that installed the menu: only that window holds its
/// expression, so it is not a session command.
fn greyed_command(id: &str) -> Option<&str> {
    session_menu_command(id).or_else(|| (id.starts_with("app:") && id.ends_with(":SILEX")).then_some("SILEX"))
}

/// A =SILEX click acts on the session that installed the menu, so it runs only
/// while a session page has focus, as the session commands do.
fn silex_click_allowed(focused: Option<&tauri::Url>) -> bool {
    focused.is_some_and(is_session_page)
}

fn set_commands_enabled<R: Runtime>(items: Vec<MenuItemKind<R>>, enabled: bool, commands: &[&str]) -> tauri::Result<()> {
    for item in items {
        let matching = greyed_command(item.id().as_ref()).is_some_and(|command| commands.contains(&command));
        if matching {
            if let Some(normal) = item.as_menuitem() { normal.set_enabled(enabled)?; }
        }
        if let Some(submenu) = item.as_submenu() { set_commands_enabled(submenu.items()?, enabled, commands)?; }
    }
    Ok(())
}

fn update_commands_menu<R: Runtime>(window: WebviewWindow<R>, enabled: bool, commands: &[&str]) -> Result<(), String> {
    if !window.is_focused().map_err(|e| e.to_string())? { return Ok(()); }
    let enabled = enabled && window.url().map(|url| is_session_page(&url)).unwrap_or(false);
    if let Some(menu) = window.app_handle().menu() {
        set_commands_enabled(menu.items().map_err(|e| e.to_string())?, enabled, commands).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn update_inline_tracing_menu<R: Runtime>(window: WebviewWindow<R>, enabled: bool) -> Result<(), String> {
    update_commands_menu(window, enabled, INLINE_INSPECTIONS)
}

#[tauri::command]
pub fn update_output_command_menu<R: Runtime>(window: WebviewWindow<R>, enabled: bool) -> Result<(), String> {
    update_commands_menu(window, enabled, OUTPUT_GREYED)
}

/// App-wide menu event handler: forwards popup-menu clicks to the webviews.
pub fn on_event<R: Runtime>(app: &tauri::AppHandle<R>, id: &str) {
    if id.starts_with("app:") {
        if let Some(command) = session_menu_command(id) {
            let focused = app.webview_windows().into_values().find(|window| window.is_focused().unwrap_or(false));
            let eligible = focused.as_ref().and_then(|window| window.url().ok())
                .map(|url| is_session_page(&url)).unwrap_or(false);
            if eligible {
                if let Some(window) = focused {
                    let _ = window.emit_to(window.label(), "ride-session-menu", command);
                }
                if INTEGRATION_RADIO.contains(&command) {
                    if let Some(menu) = app.menu() {
                        if let Ok(items) = menu.items() { let _ = check_radio(items, id); }
                    }
                }
            } else if let Some(menu) = app.menu() {
                if let Ok(items) = menu.items() { let _ = restore_checkbox(items, id); }
            }
            return;
        }
    }
    if id.starts_with("app:") && id.ends_with(":CVH") {
        for window in app.webview_windows().into_values() {
            if window.is_focused().unwrap_or(false) {
                if let Ok(url) = window.url() {
                    let session_page = matches!(url.path(), "" | "/" | "/index.html")
                        && url.query_pairs().find(|(key, _)| key == "type")
                            .map(|(_, value)| value == "editor").unwrap_or(true);
                    if session_page {
                        let _ = window.emit_to(window.label(), "ride-clear-visible-history", ());
                    }
                }
                break;
            }
        }
        return;
    }
    if id.starts_with("app:") {
        if let Some(command) = ["SC", "SA"].into_iter().find(|command| id.ends_with(&format!(":{command}"))) {
            for window in app.webview_windows().into_values() {
                if window.is_focused().unwrap_or(false) {
                    if let Ok(url) = window.url() {
                        if matches!(url.path(), "/about.html" | "/log.html") {
                            let _ = window.emit_to(window.label(), "ride-diagnostic-menu", command);
                            return;
                        }
                        if command == "SA" && url.query_pairs().any(|(key, value)| key == "type" && value == "prf") {
                            let _ = window.emit_to(window.label(), "ride-preferences-select-all", ());
                            return;
                        }
                    }
                }
            }
        }
    }
    if let Some(command) = focused_edit_command(id) {
        if let Some(window) = app.webview_windows().into_values()
            .find(|window| window.is_focused().unwrap_or(false)) {
            if window.url().map(|url| is_session_page(&url)).unwrap_or(false) {
                let _ = window.emit_to(window.label(), "ride-session-menu", command);
            }
        }
        return;
    }
    if greyed_command(id) == Some("SILEX") {
        let focused = app.webview_windows().into_values()
            .find(|window| window.is_focused().unwrap_or(false))
            .and_then(|window| window.url().ok());
        if !silex_click_allowed(focused.as_ref()) { return; }
    }
    if id.starts_with("ctx:") || id.starts_with("app:") {
        let _ = app.emit("ride-menu", id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn configurable_editing_and_interrupt_commands_route_independently_of_menu_owner() {
        for code in ["FX", "SI", "SC", "RP", "QCP", "TGC", "RD"] {
            for owner in ["main", "w1000001", "w1000012"] {
                assert_eq!(focused_edit_command(&format!("app:{owner}:7:3:2:{code}")), Some(code));
            }
        }
        assert_eq!(focused_edit_command("ctx:7:3:FX"), None);
        assert_eq!(focused_edit_command("app:main:1:2:PRF"), None);
    }

    #[test]
    fn owning_main_installs_the_menu_for_its_floating_and_helper_windows() {
        for focused in ["main", "w12", "w50"] { assert!(owns_focused_window("main", focused)); }
        assert!(owns_focused_window("w1000001", "w1000012"));
        assert!(!owns_focused_window("main", "w1000001"));
        assert!(!owns_focused_window("w1000001", "w12"));
        assert!(!owns_focused_window("w12", "w12"));
    }

    #[test]
    fn helpers_release_contextual_accelerators_but_preserve_diagnostic_find() {
        let preferences = tauri::Url::parse("http://tauri.localhost/index.html?type=prf").unwrap();
        let diagnostic = tauri::Url::parse("http://tauri.localhost/about.html").unwrap();
        let session = tauri::Url::parse("http://tauri.localhost/index.html?type=editor").unwrap();
        for command in ["FX", "SI", "SC", "RP", "QCP", "TGC", "RD"] {
            assert!(!allow_edit_accelerator(command, &preferences));
            assert_eq!(allow_edit_accelerator(command, &diagnostic), command == "SC");
            assert!(allow_edit_accelerator(command, &session));
        }
    }

    #[test]
    fn helper_menus_release_inline_and_output_accelerators_in_nested_custom_menus() {
        let commands: Vec<_> = ["FX", "SI", "SC", "RP", "QCP", "TGC", "RD", "IT", "AGC", "AGO", "TTB"]
            .into_iter().chain(INLINE_INSPECTIONS.iter().copied()).chain(OUTPUT_COMMANDS.iter().copied())
            .chain(INTEGRATION_COMMANDS.iter().copied()).collect();
        for page in ["http://tauri.localhost/index.html?type=prf", "http://tauri.localhost/about.html",
            "http://tauri.localhost/log.html", "http://tauri.localhost/index.html?type=editor&winId=12"] {
            let url = tauri::Url::parse(page).unwrap();
            let item = |command: &str| Item {
                id: format!("app:main:7:3:{command}"), label: command.into(), kind: "normal".into(),
                checked: false, enabled: true, submenu: None,
                accelerator: Some("Ctrl+Alt+Enter".into()), role: None,
            };
            let mut items = vec![Item { submenu: Some(commands.iter().map(|command| item(command)).collect()),
                ..item("Custom") }, item("CP")];
            filter_edit_accelerators(&mut items, &url);
            for (command, item) in commands.iter().zip(items[0].submenu.as_ref().unwrap()) {
                let allowed = is_session_page(&url) || (*command == "SC" && matches!(url.path(), "/about.html" | "/log.html"));
                assert_eq!(item.enabled, allowed, "{page}: {command} enabled state");
                assert_eq!(item.accelerator.is_some(), allowed, "{page}: {command} accelerator");
            }
            assert!(items[1].enabled, "clipboard commands remain available");
            assert!(items[1].accelerator.is_some());
        }
    }

    #[test]
    fn editing_commands_accept_session_and_floating_pages_and_reject_helpers() {
        for url in ["http://tauri.localhost/", "http://tauri.localhost/index.html",
            "http://tauri.localhost/index.html?type=editor&winId=12"] {
            assert!(is_session_page(&tauri::Url::parse(url).unwrap()));
        }
        for url in ["http://tauri.localhost/index.html?type=prf", "http://tauri.localhost/about.html",
            "http://tauri.localhost/log.html", "http://tauri.localhost/status.html",
            "http://tauri.localhost/dialog.html"] {
            assert!(!is_session_page(&tauri::Url::parse(url).unwrap()));
        }
    }
    #[test]
    fn inline_commands_route_semantically_regardless_of_installing_session() {
        for command in ["IT", "ITL", "ITF", "ITR", "ITA", "ITRES", "ITPL", "ITPF", "ITPR", "ITPA"] {
            for owner in ["main", "w1000001", "w1000012"] {
                let id = format!("app:{owner}:42:3:1:{command}");
                assert_eq!(session_menu_command(&id), Some(command));
            }
        }
        assert_eq!(session_menu_command("ctx:2:0:ITL"), None);
        assert_eq!(session_menu_command("app:main:1:0:PRF"), None);
        for command in ["AGC", "AGO", "TTB"] {
            assert_eq!(session_menu_command(&format!("app:main:1:0:{command}")), Some(command));
        }
    }

    #[test]
    fn integration_commands_route_semantically_regardless_of_installing_session() {
        for command in ["AGN", "AGR", "AGF", "AGK"] {
            for owner in ["main", "w1000001", "w1000012"] {
                assert_eq!(session_menu_command(&format!("app:{owner}:42:3:1:{command}")), Some(command));
            }
        }
        assert_eq!(session_menu_command("ctx:2:0:AGR"), None);
        for command in INTEGRATION_RADIO {
            assert!(INTEGRATION_COMMANDS.contains(command), "{command} is routed to the focused session");
        }
    }

    #[test]
    fn output_commands_route_semantically_regardless_of_installing_session() {
        for command in ["BXQ", "BXH", "RWQ", "RWH"] {
            for owner in ["main", "w1000001", "w1000012"] {
                assert_eq!(session_menu_command(&format!("app:{owner}:42:3:1:{command}")), Some(command));
            }
        }
        assert_eq!(session_menu_command("app:main:1:0:BXMIN"), None);
        assert_eq!(session_menu_command("ctx:2:0:BXQ"), None);
    }

    #[test]
    fn silex_items_grey_with_output_commands_but_click_in_their_own_window() {
        for owner in ["main", "w1000001"] {
            let id = format!("app:{owner}:42:3:1:SILEX");
            assert_eq!(session_menu_command(&id), None);
            assert_eq!(greyed_command(&id), Some("SILEX"));
        }
        assert_eq!(greyed_command("ctx:2:0:SILEX"), None);
        assert_eq!(greyed_command("app:main:1:0:BXQ"), Some("BXQ"));
    }

    #[test]
    fn silex_clicks_run_only_from_a_focused_session_page() {
        let url = |u: &str| tauri::Url::parse(u).unwrap();
        assert!(silex_click_allowed(Some(&url("http://tauri.localhost/index.html"))));
        assert!(silex_click_allowed(Some(&url("http://tauri.localhost/index.html?type=editor&id=12"))));
        assert!(!silex_click_allowed(Some(&url("http://tauri.localhost/about.html"))));
        assert!(!silex_click_allowed(Some(&url("http://tauri.localhost/index.html?type=prf"))));
        assert!(!silex_click_allowed(None));
    }

    #[test]
    fn session_menu_rejects_helper_pages_and_accepts_main_and_floating_editors() {
        for page in ["http://tauri.localhost/", "http://tauri.localhost/index.html",
            "http://tauri.localhost/index.html?type=editor&id=12"] {
            assert!(is_session_page(&tauri::Url::parse(page).unwrap()), "{page}");
        }
        for page in ["http://tauri.localhost/index.html?type=prf", "http://tauri.localhost/about.html",
            "http://tauri.localhost/log.html", "http://tauri.localhost/status.html",
            "http://tauri.localhost/dialog.html", "http://tauri.localhost/index.html?type=other"] {
            assert!(!is_session_page(&tauri::Url::parse(page).unwrap()), "{page}");
        }
    }

    use serde_json::json;
    use std::sync::mpsc;
    use tauri::test::{mock_app, MockRuntime};
    use tauri::{Listener, WebviewUrl, WebviewWindowBuilder};

    // Native menu items are not built here: muda creates them on the main
    // thread only (and needs GTK initialised on Linux), while the test
    // harness runs each test on its own thread.
    fn items(v: serde_json::Value) -> Vec<Item> {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn items_default_to_enabled_and_unchecked() {
        let item = &items(json!([{ "id": "a", "kind": "normal" }]))[0];
        assert!(item.enabled && !item.checked);
        assert_eq!(item.label, "");
        assert!(item.submenu.is_none() && item.accelerator.is_none() && item.role.is_none());
    }

    fn window(app: &tauri::App<MockRuntime>, label: &str) -> tauri::WebviewWindow<MockRuntime> {
        WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into())).build().unwrap()
    }

    #[test]
    fn menus_do_not_change_for_a_window_that_is_not_focused() {
        // The mock runtime never reports a window as focused.
        let app = mock_app();
        let w = window(&app, "main");
        set_app_menu(app.handle().clone(), w.clone(), items(json!([{ "id": "a", "label": "A", "kind": "normal" }]))).unwrap();
        assert!(app.handle().menu().is_none());
        update_inline_tracing_menu(w.clone(), true).unwrap();
        update_output_command_menu(w, false).unwrap();
    }

    fn events(app: &tauri::App<MockRuntime>, name: &str) -> mpsc::Receiver<String> {
        let (tx, rx) = mpsc::channel();
        app.listen(name, move |e| {
            let _ = tx.send(e.payload().to_string());
        });
        rx
    }

    #[test]
    fn clicks_on_context_and_application_items_go_to_the_webview() {
        let app = mock_app();
        let rx = events(&app, "ride-menu");
        for id in ["ctx:1:2", "app:main:3:PRF", "app:main:3:WARN:XY", "app:main:3:SA", "unrelated", "", "context:x"] {
            on_event(app.handle(), id);
        }
        let got: Vec<String> = rx.try_iter().collect();
        assert_eq!(got, vec![r#""ctx:1:2""#, r#""app:main:3:PRF""#, r#""app:main:3:WARN:XY""#, r#""app:main:3:SA""#]);
    }

    #[test]
    fn commands_that_need_a_focused_session_page_go_nowhere_without_one() {
        let app = mock_app();
        let rx = events(&app, "ride-menu");
        let session = events(&app, "ride-session-menu");
        let other = events(&app, "ride-diagnostic-menu");
        for id in [
            "app:main:3:FX", "app:main:3:SI", "app:main:3:AGC", "app:main:3:ITL", "app:main:3:BXQ",
            "app:main:3:SILEX", "app:main:3:CVH", "app:main:3:SC",
        ] {
            on_event(app.handle(), id);
        }
        // Events are delivered to listeners before `emit` returns.
        for r in [&rx, &session, &other] {
            assert!(r.try_recv().is_err());
        }
    }
}
