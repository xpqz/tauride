use enigo::{Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};
use std::time::Duration;
use tauri::menu::MenuItemKind;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

fn menu_command_item<R: Runtime>(items: Vec<MenuItemKind<R>>, command: &str, silex_label: Option<&str>) -> Result<Option<MenuItemKind<R>>, String> {
    let label = match command {
        "CVH" => "Clear Visible History",
        "TTB" => "Show Trace/Edit Toolbar",
        "LBR" => "Show Language Bar",
        "SBR" => "Show Status Bar",
        "WRP" => "Line Wrapping in Session",
        "PRF" => "Preferences...",
        "AGO" => "Observe Session",
        "AGC" => "Allow Control",
        _ => "",
    };
    for item in items {
        let text = if let Some(menu_item) = item.as_menuitem() {
            Some(menu_item.text().map_err(|e| e.to_string())?)
        } else if let Some(menu_item) = item.as_check_menuitem() {
            Some(menu_item.text().map_err(|e| e.to_string())?)
        } else {
            None
        };
        let matches_label = text.as_deref() == Some(label)
            || (command == "PRF" && text.as_deref() == Some("Settings…"));
        // A =SILEX item is addressed by its label: its id only says it is one.
        let silex_match = command != "SILEX" || silex_label.is_none_or(|wanted| text.as_deref() == Some(wanted));
        if (item.id().as_ref().ends_with(&format!(":{command}")) && silex_match) || (!label.is_empty() && matches_label) {
            return Ok(Some(item));
        }
        if let Some(submenu) = item.as_submenu() {
            if let Some(found) = menu_command_item(submenu.items().map_err(|e| e.to_string())?, command, silex_label)? {
                return Ok(Some(found));
            }
        }
    }
    Ok(None)
}

fn menu_item_labels<R: Runtime>(items: Vec<MenuItemKind<R>>) -> Result<Vec<String>, String> {
    let mut labels = Vec::new();
    for item in items {
        let text = if let Some(menu_item) = item.as_menuitem() {
            Some(menu_item.text().map_err(|e| e.to_string())?)
        } else if let Some(menu_item) = item.as_check_menuitem() {
            Some(menu_item.text().map_err(|e| e.to_string())?)
        } else { None };
        if let Some(text) = text { labels.push(format!("{}={text:?}", item.id().as_ref())); }
        if let Some(submenu) = item.as_submenu() {
            labels.extend(menu_item_labels(submenu.items().map_err(|e| e.to_string())?)?);
        }
    }
    Ok(labels)
}

fn installed_menu_command_item<R: Runtime>(app: &AppHandle<R>, command: &str, silex_label: Option<&str>) -> Result<MenuItemKind<R>, String> {
    if !["SC", "SA", "LBR", "SBR", "WRP", "PRF", "CVH", "TTB", "AGO", "AGC", "FX", "SI", "RP", "QCP", "TGC", "RD",
        "IT", "ITL", "ITF", "ITR", "ITA", "ITRES", "ITPL", "ITPF", "ITPR", "ITPA",
        "SILEX", "AGN", "AGR", "AGF", "AGK"].contains(&command) { return Err("Unsupported test menu command".into()); }
    let menu = app.menu().ok_or("No application menu")?;
    let items = menu.items().map_err(|e| e.to_string())?;
    if let Some(item) = menu_command_item(items.clone(), command, silex_label)? { return Ok(item); }
    Err(format!("No application menu item for {command}; installed: {}", menu_item_labels(items)?.join(", ")))
}

#[tauri::command]
pub fn ui_test_menu_command<R: Runtime>(app: AppHandle<R>, command: String, dispatch: Option<bool>, expected_checked: Option<bool>, expected_enabled: Option<bool>, label: Option<String>) -> Result<String, String> {
    let item = installed_menu_command_item(&app, &command, label.as_deref())?;
    let id = item.id().as_ref().to_string();
    let checked = item.as_check_menuitem()
        .map(|menu_item| menu_item.is_checked().map_err(|e| e.to_string())).transpose()?;
    if let Some(expected) = expected_checked {
        if checked != Some(expected) {
            return Err(format!("Installed menu {command} checked state is {checked:?}, expected {expected}"));
        }
    }
    if let Some(expected) = expected_enabled {
        let enabled = if let Some(menu_item) = item.as_menuitem() {
            menu_item.is_enabled().map_err(|e| e.to_string())?
        } else if let Some(menu_item) = item.as_check_menuitem() {
            menu_item.is_enabled().map_err(|e| e.to_string())?
        } else { return Err(format!("Menu {command} is not a command item")); };
        if enabled != expected {
            return Err(format!("Installed menu {command} enabled state is {enabled}, expected {expected}"));
        }
    }
    if dispatch.unwrap_or(true) {
        if let (Some(before), Some(checkbox)) = (checked, item.as_check_menuitem()) {
            checkbox.set_checked(!before).map_err(|e| e.to_string())?;
        }
        crate::menu::on_event(&app, &id);
    }
    Ok(id)
}

pub fn guard_parent(app: tauri::AppHandle) {
    if std::env::var("TAURI_UI_TEST_STDIN").as_deref() != Ok("1") { return; }
    std::thread::spawn(move || {
        use std::io::Read;
        let mut input = std::io::stdin().lock();
        let mut buffer = [0; 256];
        loop {
            match input.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
        }
        app.exit(0);
    });
}

static INPUT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn input_error(error: impl std::fmt::Display) -> String {
    format!("Native UI input failed: {error}. Unlock the desktop and grant Tauride input/accessibility permission.")
}

#[cfg(target_os = "macos")]
pub async fn owned_sheet_focused(window: &WebviewWindow) -> Result<bool, String> {
    let target = window.clone();
    on_main_thread(window, move || {
        let marker = objc2::MainThreadMarker::new().expect("Tauri main thread");
        let app = objc2_app_kit::NSApplication::sharedApplication(marker);
        let pointer = target.ns_window().map_err(input_error)?;
        let parent = unsafe { &*(pointer as *const objc2_app_kit::NSWindow) };
        Ok(app.isActive() && app.keyWindow().is_some_and(|key| {
            key.isVisible() && key.sheetParent().is_some_and(|sheet_parent| std::ptr::eq(&*sheet_parent, parent))
        }))
    }).await
}

/// Whether a visible GTK dialog whose transient parent is `window` holds the
/// desktop focus.
#[cfg(target_os = "linux")]
pub async fn owned_sheet_focused(window: &WebviewWindow) -> Result<bool, String> {
    let target = window.clone();
    on_main_thread(window, move || {
        use gtk::prelude::*;
        let parent = target.gtk_window().map_err(input_error)?;
        let parent = parent.upcast_ref::<gtk::Window>();
        Ok(gtk::Window::list_toplevels().into_iter()
            .filter_map(|w| w.downcast::<gtk::Dialog>().ok())
            .any(|d| d.is_visible() && d.is_active() && d.transient_for().as_ref() == Some(parent)))
    }).await
}

pub async fn focused(window: &WebviewWindow) -> Result<bool, String> {
    // Tao's is_focused requires keyboard focus on the top-level HWND, but WebView2's
    // child window holds it, so the foreground window is the OS focus on Windows.
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        let hwnd = window.hwnd().map_err(input_error)?;
        Ok(unsafe { GetForegroundWindow() } as isize == hwnd.0 as isize)
    }
    // A box owned by the window holds the focus for it, as a sheet does on macOS.
    #[cfg(target_os = "linux")]
    { Ok(window.is_focused().map_err(input_error)? || owned_sheet_focused(window).await?) }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    { window.is_focused().map_err(input_error) }
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        let target = window.clone();
        window.run_on_main_thread(move || {
            let marker = objc2::MainThreadMarker::new().expect("Tauri main thread");
            let app = objc2_app_kit::NSApplication::sharedApplication(marker);
            let owned = target.ns_window().ok().is_some_and(|pointer| {
                let parent = unsafe { &*(pointer as *const objc2_app_kit::NSWindow) };
                app.keyWindow().is_some_and(|key| {
                    std::ptr::eq(&*key, parent) || key.sheetParent().is_some_and(|sheet_parent| std::ptr::eq(&*sheet_parent, parent))
                })
            });
            let _ = send.send(app.isActive() && owned);
        }).map_err(input_error)?;
        receive.await.map_err(input_error)
    }
}

async fn focus(window: &WebviewWindow) -> Result<(), String> {
    if focused(window).await? { return Ok(()); }
    window.set_focus().map_err(input_error)?;
    for _ in 0..40 {
        if focused(window).await? { return Ok(()); }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    Err(input_error("the target window could not receive desktop focus"))
}

fn native_input() -> Result<Enigo, String> {
    Enigo::new(&Settings {
        open_prompt_to_get_permissions: false,
        release_keys_when_dropped: true,
        ..Settings::default()
    }).map_err(input_error)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
async fn on_main_thread<T: Send + 'static>(
    window: &WebviewWindow,
    action: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    window.run_on_main_thread(move || {
        let _ = send.send(action());
    }).map_err(input_error)?;
    receive.await.map_err(input_error)?
}

fn special_key(value: char) -> Option<(Key, bool)> {
    Some(match value {
        '\u{e008}' => (Key::Shift, true),
        '\u{e009}' => (Key::Control, true),
        '\u{e00a}' => (Key::Alt, true),
        '\u{e03d}' => (Key::Meta, true),
        '\u{e006}' | '\u{e007}' => (Key::Return, false),
        '\u{e00c}' => (Key::Escape, false),
        '\u{e032}' => (Key::F2, false),
        '\u{e03c}' => (Key::F12, false),
        '\u{e003}' => (Key::Backspace, false),
        '\u{e004}' => (Key::Tab, false),
        '\u{e010}' => (Key::End, false),
        '\u{e011}' => (Key::Home, false),
        '\u{e012}' => (Key::LeftArrow, false),
        '\u{e013}' => (Key::UpArrow, false),
        '\u{e014}' => (Key::RightArrow, false),
        '\u{e015}' => (Key::DownArrow, false),
        _ => return None,
    })
}

/// Cancels the native file picker of the target window (the calling window if
/// none is named): on macOS its focused sheet, on Linux the GTK chooser whose
/// transient parent it is. With `close` on Linux, the chooser is closed as its
/// close box closes it. Fails if the window has no such picker.
#[tauri::command]
pub async fn ui_test_cancel_file_dialog(app: AppHandle, window: WebviewWindow, target_label: Option<String>, close: Option<bool>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2::ClassType;
        use objc2_foundation::NSObjectProtocol;
        let _ = close;
        let target = if let Some(label) = target_label {
            app.get_webview_window(&label).ok_or_else(|| format!("no window {label}"))?
        } else { window };
        let owner = target.clone();
        return on_main_thread(&target, move || {
            let marker = objc2::MainThreadMarker::new().expect("Tauri main thread");
            let application = objc2_app_kit::NSApplication::sharedApplication(marker);
            let key = application.keyWindow().ok_or("No native file picker is focused")?;
            let pointer = owner.ns_window().map_err(input_error)?;
            let parent = unsafe { &*(pointer as *const objc2_app_kit::NSWindow) };
            if !application.isActive() || !key.sheetParent().is_some_and(|sheet_parent| std::ptr::eq(&*sheet_parent, parent))
                || !key.isKindOfClass(objc2_app_kit::NSSavePanel::class()) {
                return Err("The focused native file picker does not belong to the target window".into());
            }
            let panel = unsafe { &*(objc2::rc::Retained::as_ptr(&key) as *const objc2_app_kit::NSSavePanel) };
            unsafe { panel.cancel(None); }
            Ok(())
        }).await;
    }
    #[cfg(target_os = "linux")]
    {
        let target = if let Some(label) = target_label {
            app.get_webview_window(&label).ok_or_else(|| format!("no window {label}"))?
        } else { window };
        let owner = target.clone();
        on_main_thread(&target, move || {
            use gtk::prelude::*;
            let parent = owner.gtk_window().map_err(input_error)?;
            let parent = parent.upcast_ref::<gtk::Window>();
            let chooser = gtk::Window::list_toplevels().into_iter()
                .filter_map(|w| w.downcast::<gtk::FileChooserDialog>().ok())
                .find(|d| d.is_visible() && d.transient_for().as_ref() == Some(parent))
                .ok_or("The window has no native file picker")?;
            if close == Some(true) { chooser.close() } else { chooser.response(gtk::ResponseType::Cancel) }
            Ok(())
        }).await
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    { let _ = (app, window, target_label, close); Err("Native file picker cancellation test is only supported on macOS and Linux".into()) }
}

/// Answers the message box that belongs to the target window (the calling
/// window if none is named) with button `response`, or closes it when
/// `response` is negative. Fails if the window has no such box. On Linux the
/// box is a GTK message box; on Windows, a task dialog with custom buttons.
#[tauri::command]
pub async fn ui_test_answer_message(app: AppHandle, window: WebviewWindow, response: i32, target_label: Option<String>) -> Result<(), String> {
    let target = if let Some(label) = target_label {
        app.get_webview_window(&label).ok_or_else(|| format!("no window {label}"))?
    } else { window };
    #[cfg(target_os = "linux")]
    {
        let owner = target.clone();
        on_main_thread(&target, move || {
            use gtk::prelude::*;
            let parent = owner.gtk_window().map_err(input_error)?;
            let parent = parent.upcast_ref::<gtk::Window>();
            let dialog = gtk::Window::list_toplevels().into_iter()
                .filter_map(|w| w.downcast::<gtk::MessageDialog>().ok())
                .find(|d| d.is_visible() && d.transient_for().as_ref() == Some(parent))
                .ok_or("The window has no native message box")?;
            dialog.response(if response < 0 { gtk::ResponseType::DeleteEvent } else { gtk::ResponseType::Other(response as u16) });
            Ok(())
        }).await
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Controls::TDM_CLICK_BUTTON;
        use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, IDCANCEL};
        let owner = target.hwnd().map_err(input_error)?.0 as isize;
        let dialog = crate::dialog::task_dialog_of(owner).ok_or("The window has no native message box")?;
        let button = if response < 0 { IDCANCEL } else { crate::dialog::TASK_BUTTON_FIRST + response };
        if unsafe { PostMessageW(dialog as _, TDM_CLICK_BUTTON as u32, button as usize, 0) } == 0 {
            return Err("The message box did not take the click".into());
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    { let _ = (target, response); Err("Answering a native message box is only supported on Linux and Windows".into()) }
}

#[tauri::command]
pub async fn ui_test_keys(app: AppHandle, window: WebviewWindow, keys: Vec<String>, target_label: Option<String>) -> Result<(), String> {
    let _lock = INPUT.lock().await;
    let target = if let Some(label) = target_label {
        app.get_webview_window(&label).ok_or_else(|| format!("no window {label}"))?
    } else { window };
    focus(&target).await?;
    #[cfg(target_os = "macos")]
    return on_main_thread(&target, move || send_keys(keys)).await;
    #[cfg(not(target_os = "macos"))]
    send_keys(keys)
}

fn character_key(ch: char) -> Key {
    #[cfg(target_os = "macos")]
    match ch {
        '/' => return Key::Other(0x2c),
        ',' => return Key::Other(0x2b),
        _ => {}
    }
    Key::Unicode(ch)
}

/// The key that types `ch` with Shift held, on a US keyboard, which the X displays of the tests have.
///
/// Enigo types a character that has no key of its own by binding a spare key to it, and unbinds
/// that key when it is dropped. An app that has yet to handle the key press then gets no character.
#[cfg(any(target_os = "linux", test))]
fn shifted_key(ch: char) -> Option<char> {
    if ch.is_ascii_uppercase() { return Some(ch.to_ascii_lowercase()); }
    let index = "~!@#$%^&*()_+{}|:\"<>?".find(ch)?;
    "`1234567890-=[]\\;',./".chars().nth(index)
}

fn send_keys(keys: Vec<String>) -> Result<(), String> {
    // Enigo releases held modifiers on Drop, including after an input error.
    let mut input = native_input()?;
    let mut modifiers = Vec::new();
    for value in keys {
        for ch in value.chars() {
            if let Some((key, modifier)) = special_key(ch) {
                if modifier {
                    input.key(key, Direction::Press).map_err(input_error)?;
                    modifiers.push(key);
                } else {
                    input.key(key, Direction::Click).map_err(input_error)?;
                }
            } else if ('\u{e000}'..='\u{f8ff}').contains(&ch) {
                return Err(format!("Unsupported WebDriver key U+{:04X}", ch as u32));
            } else if !modifiers.is_empty() || ch.is_ascii_lowercase() || ch.is_ascii_digit() {
                input.key(character_key(ch), Direction::Click).map_err(input_error)?;
            } else {
                #[cfg(target_os = "linux")]
                if let Some(base) = shifted_key(ch) {
                    input.key(Key::Shift, Direction::Press).map_err(input_error)?;
                    input.key(Key::Unicode(base), Direction::Click).map_err(input_error)?;
                    input.key(Key::Shift, Direction::Release).map_err(input_error)?;
                    continue;
                }
                input.text(&ch.to_string()).map_err(input_error)?;
            }
        }
    }
    for modifier in modifiers.into_iter().rev() {
        input.key(modifier, Direction::Release).map_err(input_error)?;
    }
    Ok(())
}

/// Rectangle in screen units: points on macOS, physical pixels elsewhere.
#[derive(Clone, Copy)]
struct Rect { x: f64, y: f64, width: f64, height: f64 }

/// Window geometry in screen units, with the screen units per logical point.
struct Geometry { outer: Rect, webview: Rect, unit: f64 }

#[cfg(target_os = "macos")]
fn mac_geometry(inner: *mut std::ffi::c_void) -> Result<Geometry, String> {
    use objc2_app_kit::{NSScreen, NSView};
    use objc2_foundation::NSPoint;
    let marker = objc2::MainThreadMarker::new().expect("Tauri main thread");
    // Tauri supplies the live WKWebView on its main thread; use its own origin.
    let content = unsafe { &*(inner.cast::<NSView>()) };
    let native = content.window().ok_or_else(|| input_error("webview has no window"))?;
    let bounds = content.bounds();
    let insets = content.safeAreaInsets();
    let screens = NSScreen::screens(marker);
    if screens.count() == 0 { return Err(input_error("desktop has no screens")); }
    // AppKit has a bottom-left origin; CoreGraphics uses the primary screen's top-left.
    let primary = screens.objectAtIndex(0).frame();
    let flip = |y: f64| primary.origin.y + primary.size.height - y;
    // WebKit's CSS viewport starts inside the native view's safe area.
    let local_x = bounds.origin.x + insets.left;
    let local_y = if content.isFlipped() { bounds.origin.y + insets.top }
        else { bounds.origin.y + bounds.size.height - insets.top };
    let origin = native.convertPointToScreen(content.convertPoint_toView(NSPoint::new(local_x, local_y), None));
    let frame = native.frame();
    Ok(Geometry {
        outer: Rect { x: frame.origin.x, y: flip(frame.origin.y + frame.size.height), width: frame.size.width, height: frame.size.height },
        webview: Rect {
            x: origin.x, y: flip(origin.y),
            width: bounds.size.width - insets.left - insets.right,
            height: bounds.size.height - insets.top - insets.bottom,
        },
        unit: 1.0,
    })
}

#[cfg(target_os = "macos")]
async fn geometry(window: &WebviewWindow) -> Result<Geometry, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    window.with_webview(move |webview| {
        let _ = send.send(mac_geometry(webview.inner()));
    }).map_err(input_error)?;
    receive.await.map_err(input_error)?
}

/// The window's visible frame. The DWM extended bounds exclude the invisible resize border.
#[cfg(windows)]
fn outer_rect(window: &WebviewWindow) -> Result<Rect, String> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
    let hwnd = window.hwnd().map_err(input_error)?;
    let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    let status = unsafe {
        DwmGetWindowAttribute(hwnd.0 as _, DWMWA_EXTENDED_FRAME_BOUNDS as u32, (&mut rect as *mut RECT).cast(), std::mem::size_of::<RECT>() as u32)
    };
    if status != 0 { return Err(input_error(format!("DwmGetWindowAttribute failed: {status:#x}"))); }
    Ok(Rect {
        x: f64::from(rect.left), y: f64::from(rect.top),
        width: f64::from(rect.right - rect.left), height: f64::from(rect.bottom - rect.top),
    })
}

#[cfg(all(not(target_os = "macos"), not(windows)))]
fn outer_rect(window: &WebviewWindow) -> Result<Rect, String> {
    let origin = window.outer_position().map_err(input_error)?;
    let size = window.outer_size().map_err(input_error)?;
    Ok(Rect { x: f64::from(origin.x), y: f64::from(origin.y), width: f64::from(size.width), height: f64::from(size.height) })
}

#[cfg(not(target_os = "macos"))]
async fn geometry(window: &WebviewWindow) -> Result<Geometry, String> {
    let unit = window.scale_factor().map_err(input_error)?;
    let origin = window.inner_position().map_err(input_error)?;
    let size = window.inner_size().map_err(input_error)?;
    Ok(Geometry {
        outer: outer_rect(window)?,
        webview: Rect { x: f64::from(origin.x), y: f64::from(origin.y), width: f64::from(size.width), height: f64::from(size.height) },
        unit,
    })
}

/// Maps a point in logical units, measured from the webview's or the outer frame's
/// top-left corner, to a screen position. A point outside that frame is an error, except
/// that in the outer frame it may lie up to `margin` logical units beyond it: on Windows a
/// drag on a window edge starts on the resize border outside the visible frame, and on
/// every platform it ends beyond the frame when it enlarges the window.
async fn to_screen(window: &WebviewWindow, x: f64, y: f64, frame: Option<&str>, margin: f64) -> Result<(i32, i32), String> {
    if !x.is_finite() || !y.is_finite() { return Err("Pointer coordinates must be finite".into()); }
    let name = frame.unwrap_or("webview");
    if name != "webview" && name != "outer" { return Err(format!("Unknown pointer frame {name:?}")); }
    let geometry = geometry(window).await?;
    let rect = if name == "outer" { geometry.outer } else { geometry.webview };
    let (dx, dy) = (x * geometry.unit, y * geometry.unit);
    let margin = if name == "outer" { margin * geometry.unit } else { 0.0 };
    if dx < -margin || dy < -margin || dx >= rect.width + margin || dy >= rect.height + margin {
        return Err(format!("Pointer target is outside the {}", if name == "outer" { "window frame" } else { "webview" }));
    }
    Ok(((rect.x + dx).round() as i32, (rect.y + dy).round() as i32))
}

const STEP: Duration = Duration::from_millis(16);
/// How far beyond the window a drag in the outer frame may end, in logical units.
const LEAVING_MARGIN: f64 = 200.0;
/// How far beyond the visible window a drag in the outer frame may start, in logical
/// units: enough to reach the invisible resize border Windows puts around the frame.
/// Elsewhere the resize border lies inside the outer frame.
const BORDER_MARGIN: f64 = if cfg!(windows) { 16.0 } else { 0.0 };
const SETTLE: Duration = Duration::from_millis(100);

/// Native pointer that releases the left button when dropped, whichever way a gesture ends.
struct Pointer { input: Enigo, down: bool }

impl Pointer {
    fn new() -> Result<Self, String> { Ok(Pointer { input: native_input()?, down: false }) }
    fn move_to(&mut self, (x, y): (i32, i32)) -> Result<(), String> {
        self.input.move_mouse(x, y, Coordinate::Abs).map_err(input_error)
    }
    fn press(&mut self) -> Result<(), String> {
        // Set before the call: a failure after the OS saw the press must still release.
        self.down = true;
        self.input.button(Button::Left, Direction::Press).map_err(input_error)
    }
    fn release(&mut self) -> Result<(), String> {
        // Cleared only once the OS accepted the release, so Drop retries a failed one.
        self.input.button(Button::Left, Direction::Release).map_err(input_error)?;
        self.down = false;
        Ok(())
    }
}

impl Drop for Pointer {
    fn drop(&mut self) {
        if self.down { let _ = self.input.button(Button::Left, Direction::Release); }
    }
}

/// Runs a pointer gesture off the main thread, which stays free to deliver the events.
/// The input lock moves into the task so cancelling the command cannot free it mid-gesture.
async fn gesture(lock: tokio::sync::MutexGuard<'static, ()>, action: impl FnOnce(Pointer) -> Result<(), String> + Send + 'static) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = lock;
        action(Pointer::new()?)
    })
        .await.map_err(input_error)?
}

#[tauri::command]
pub async fn ui_test_move_to(window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    let lock = INPUT.lock().await;
    focus(&window).await?;
    let target = to_screen(&window, x, y, None, 0.0).await?;
    gesture(lock, move |mut pointer| pointer.move_to(target)).await
}

#[tauri::command]
pub async fn ui_test_click(window: WebviewWindow, x: f64, y: f64, frame: Option<String>, count: Option<u32>) -> Result<(), String> {
    let count = count.unwrap_or(1);
    if !(1..=2).contains(&count) { return Err("Click count must be 1 or 2".into()); }
    let lock = INPUT.lock().await;
    focus(&window).await?;
    let target = to_screen(&window, x, y, frame.as_deref(), 0.0).await?;
    gesture(lock, move |mut pointer| {
        pointer.move_to(target)?;
        std::thread::sleep(SETTLE);
        // macOS takes the number of the click from the event, which one pointer counts.
        for _ in 0..count {
            pointer.press()?;
            std::thread::sleep(STEP);
            pointer.release()?;
        }
        Ok(())
    }).await
}

#[tauri::command]
pub async fn ui_test_drag(window: WebviewWindow, from: [f64; 2], to: [f64; 2], steps: u32, frame: Option<String>, fail_after_press: Option<bool>) -> Result<(), String> {
    if !(1..=200).contains(&steps) { return Err("Drag steps must be between 1 and 200".into()); }
    let lock = INPUT.lock().await;
    focus(&window).await?;
    // Both ends are resolved before the press, in screen space, so a drag that moves
    // the window still follows the pointer.
    let start = to_screen(&window, from[0], from[1], frame.as_deref(), BORDER_MARGIN).await?;
    let end = to_screen(&window, to[0], to[1], frame.as_deref(), LEAVING_MARGIN).await?;
    gesture(lock, move |mut pointer| {
        pointer.move_to(start)?;
        // A window edge is a narrow target: the pointer rests on it before the press.
        std::thread::sleep(SETTLE);
        pointer.press()?;
        std::thread::sleep(STEP);
        // Lets a test prove the guard releases the button when a gesture fails mid-drag.
        if fail_after_press.unwrap_or(false) { return Err("Injected failure after the press".into()); }
        for step in 1..=steps {
            let t = f64::from(step) / f64::from(steps);
            let at = |a: i32, b: i32| (f64::from(a) + f64::from(b - a) * t).round() as i32;
            pointer.move_to((at(start.0, end.0), at(start.1, end.1)))?;
            std::thread::sleep(STEP);
        }
        // The page handles the last move before the button goes up.
        std::thread::sleep(SETTLE);
        pointer.release()
    }).await
}

#[derive(serde::Serialize)]
struct FrameRect { x: f64, y: f64, width: f64, height: f64 }

#[derive(serde::Serialize)]
struct FrameInset { left: f64, top: f64 }

#[derive(serde::Serialize)]
pub struct FrameInfo { outer: FrameRect, inset: FrameInset, scale: f64 }

/// Window geometry in logical points: the outer frame on screen, the offset of the
/// webview inside it, and the scale factor.
#[tauri::command]
pub async fn ui_test_frame(window: WebviewWindow) -> Result<FrameInfo, String> {
    let geometry = geometry(&window).await?;
    let scale = window.scale_factor().map_err(input_error)?;
    let unit = geometry.unit;
    Ok(FrameInfo {
        outer: FrameRect {
            x: geometry.outer.x / unit, y: geometry.outer.y / unit,
            width: geometry.outer.width / unit, height: geometry.outer.height / unit,
        },
        inset: FrameInset {
            left: (geometry.webview.x - geometry.outer.x) / unit,
            top: (geometry.webview.y - geometry.outer.y) / unit,
        },
        scale,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webdriver_function_keys_are_native_clicks() {
        assert_eq!(special_key('\u{e032}'), Some((Key::F2, false)));
        assert_eq!(special_key('\u{e03c}'), Some((Key::F12, false)));
        assert_eq!(special_key('\u{e03d}'), Some((Key::Meta, true)));
    }

    #[test]
    fn shifted_characters_have_the_key_of_a_us_keyboard() {
        assert_eq!(shifted_key('+'), Some('='));
        assert_eq!(shifted_key('~'), Some('`'));
        assert_eq!(shifted_key('|'), Some('\\'));
        assert_eq!(shifted_key('?'), Some('/'));
        assert_eq!(shifted_key('A'), Some('a'));
        assert_eq!(shifted_key('='), None);
        assert_eq!(shifted_key('⍳'), None);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn modified_punctuation_uses_physical_keys() {
        assert_eq!(character_key('/'), Key::Other(0x2c));
        assert_eq!(character_key(','), Key::Other(0x2b));
        assert_eq!(character_key('s'), Key::Unicode('s'));
    }

    #[test]
    #[cfg(not(target_os = "macos"))]
    fn other_platform_character_mapping_is_unchanged() {
        assert_eq!(character_key('/'), Key::Unicode('/'));
        assert_eq!(character_key(','), Key::Unicode(','));
    }
}

/// Maximises or minimises the window or makes it full screen, or restores it, as its title bar
/// does; pages may not.
#[tauri::command]
pub fn ui_test_spread(window: WebviewWindow, mode: String, on: bool) -> Result<(), String> {
    match (mode.as_str(), on) {
        ("fullscreen", _) => window.set_fullscreen(on),
        ("minimized", true) => window.minimize(),
        ("minimized", false) => window.unminimize(),
        (_, true) => window.maximize(),
        (_, false) => window.unmaximize(),
    }.map_err(|e| e.to_string())
}

/// Saves the state of the window now, and tells whether the window is minimised.
#[tauri::command]
pub fn ui_test_save_state(app: AppHandle, window: WebviewWindow) -> Result<bool, String> {
    crate::winstate::save_now(&app, window.label());
    window.is_minimized().map_err(|e| e.to_string())
}

/// PIDs of the processes the app spawned and still runs, with their descendants.
#[tauri::command]
pub fn ui_test_spawned_pids<R: Runtime>(app: AppHandle<R>) -> Vec<u32> {
    app.state::<crate::proc::Procs>().spawned_pids()
}
