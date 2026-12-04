//! Native dialogs for the shim's dialog.*Sync calls, run synchronously from
//! the ridesync:// handler on the main (GTK or Win32 UI) thread, as
//! Electron's *Sync dialogs block the caller.

use crate::sync;
use serde_json::Value;
use tauri::{AppHandle, Runtime};
#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
use {serde_json::json, tauri::Manager};

#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
fn parent_window<R: Runtime>(app: &AppHandle<R>, a: &Value) -> Option<tauri::WebviewWindow<R>> {
    let id = a.get("window").and_then(Value::as_u64).unwrap_or(1) as u32;
    app.get_webview_window(&crate::win::label_of(id)).or_else(|| app.get_webview_window("main"))
}

#[cfg(target_os = "linux")]
fn parent<R: Runtime>(app: &AppHandle<R>, a: &Value) -> Option<gtk::ApplicationWindow> {
    parent_window(app, a).and_then(|w| w.gtk_window().ok())
}

#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
fn s<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str).filter(|v| !v.is_empty())
}

#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
fn buttons(a: &Value) -> Vec<String> {
    a.get("buttons")
        .and_then(Value::as_array)
        .map(|b| b.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .filter(|b: &Vec<String>| !b.is_empty())
        .unwrap_or_else(|| vec!["OK".into()])
}

#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
/// The parts of a showOpenDialog/showSaveDialog request that do not depend on
/// the platform's file chooser.
struct FileRequest<'a> {
    save: bool,
    multi: bool,
    directory: bool,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    hidden: bool,
    title: Option<&'a str>,
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    button_label: Option<&'a str>,
    default_path: Option<&'a str>,
    filters: Vec<FileFilter<'a>>,
}

#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
struct FileFilter<'a> {
    name: Option<&'a str>,
    extensions: Vec<&'a str>,
}

#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
impl<'a> FileRequest<'a> {
    fn parse(a: &'a Value) -> Self {
        let props: Vec<&str> = a
            .get("properties")
            .and_then(Value::as_array)
            .map(|p| p.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let filters = a
            .get("filters")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|f| FileFilter {
                name: f.get("name").and_then(Value::as_str),
                extensions: f
                    .get("extensions")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect(),
            })
            .collect();
        FileRequest {
            save: a.get("save").and_then(Value::as_bool).unwrap_or(false),
            multi: props.contains(&"multiSelections"),
            directory: props.contains(&"openDirectory"),
            hidden: props.contains(&"showHiddenFiles"),
            title: s(a, "title"),
            button_label: s(a, "buttonLabel"),
            default_path: s(a, "defaultPath"),
            filters,
        }
    }
}

/// How a defaultPath is applied: an existing directory is opened as is; any
/// other path opens its parent directory when that exists and preselects the
/// file name.
#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
#[derive(Debug, PartialEq)]
enum DefaultTarget<'a> {
    Directory(&'a std::path::Path),
    File { dir: Option<&'a std::path::Path>, name: Option<&'a std::ffi::OsStr> },
}

#[cfg(any(target_os = "linux", windows, target_os = "macos"))]
fn default_target(path: &std::path::Path) -> DefaultTarget<'_> {
    if path.is_dir() {
        DefaultTarget::Directory(path)
    } else {
        DefaultTarget::File { dir: path.parent().filter(|d| d.is_dir()), name: path.file_name() }
    }
}

/// GTK filters match glob patterns; Electron extensions omit the dot, and
/// "*" matches everything.
#[cfg(target_os = "linux")]
fn gtk_pattern(ext: &str) -> String {
    if ext == "*" { "*".to_string() } else { format!("*.{ext}") }
}

#[cfg(feature = "ui-tests")]
fn message_trace(a: &Value) -> Value {
    fn bounded(text: &str, limit: usize) -> String {
        let mut end = text.len().min(limit);
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        let mut result = text[..end].to_owned();
        if end < text.len() {
            result.push('…');
        }
        result
    }
    let text = |key, limit| bounded(a.get(key).and_then(Value::as_str).unwrap_or(""), limit);
    let labels: Vec<String> = a.get("buttons").and_then(Value::as_array).into_iter().flatten()
        .filter_map(Value::as_str).take(8).map(|label| bounded(label, 64)).collect();
    serde_json::json!({
        "window": a.get("window").and_then(Value::as_u64),
        "type": text("type", 32), "title": text("title", 256),
        "message": text("message", 1024), "detail": text("detail", 1024),
        "buttons": if labels.is_empty() { vec!["OK".into()] } else { labels },
        "defaultId": a.get("defaultId").and_then(Value::as_u64),
        "cancelId": a.get("cancelId").and_then(Value::as_u64)
    })
}

#[cfg(feature = "ui-tests")]
pub(crate) fn trace_message(a: &Value) {
    eprintln!("[ui-test-dialog] {}", message_trace(a));
}

fn cancellation_index(options: &Value) -> i64 {
    options.get("cancelId").and_then(Value::as_i64).unwrap_or(0)
}

/// A GTK message box for showMessageBox options: type, title, message, detail,
/// buttons, defaultId, cancelId, checkboxLabel, checkboxChecked. Button `i`
/// answers `ResponseType::Other(i)`; closing the box answers DeleteEvent.
#[cfg(target_os = "linux")]
fn gtk_message<R: Runtime>(app: &AppHandle<R>, a: &Value) -> (gtk::MessageDialog, Option<gtk::CheckButton>) {
    use gtk::prelude::*;
    let kind = match s(a, "type") {
        Some("error") => gtk::MessageType::Error,
        Some("warning") => gtk::MessageType::Warning,
        Some("question") => gtk::MessageType::Question,
        Some("info") => gtk::MessageType::Info,
        _ => gtk::MessageType::Other,
    };
    let parent = parent(app, a);
    let d = gtk::MessageDialog::new(
        parent.as_ref(),
        gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
        kind,
        gtk::ButtonsType::None,
        s(a, "message").unwrap_or(""),
    );
    d.set_title(s(a, "title").unwrap_or("Tauride"));
    // GTK makes a message dialog without a Cancel/Close-type button ignore
    // close requests; Electron answers them, and Escape, with cancelId.
    d.set_deletable(true);
    d.connect_delete_event(|d, _| {
        d.response(gtk::ResponseType::DeleteEvent);
        gtk::glib::Propagation::Stop
    });
    if let Some(detail) = s(a, "detail") {
        d.set_secondary_text(Some(detail));
    }
    for (i, b) in buttons(a).iter().enumerate() {
        // Electron marks access keys with &, GTK with _.
        d.add_button(&b.replace('&', "_"), gtk::ResponseType::Other(i as u16));
    }
    if let Some(def) = a.get("defaultId").and_then(Value::as_u64) {
        d.set_default_response(gtk::ResponseType::Other(def as u16));
    }
    let check = s(a, "checkboxLabel").map(|label| {
        let c = gtk::CheckButton::with_label(label);
        c.set_active(a.get("checkboxChecked").and_then(Value::as_bool).unwrap_or(false));
        if let Ok(area) = d.message_area().downcast::<gtk::Box>() {
            area.add(&c);
        }
        c.show();
        c
    });
    (d, check)
}

/// The showMessageBox answer for a GTK response: {response, checkboxChecked}.
#[cfg(target_os = "linux")]
fn gtk_message_answer(a: &Value, r: gtk::ResponseType, check: Option<&gtk::CheckButton>) -> Value {
    use gtk::prelude::*;
    let response = match r {
        gtk::ResponseType::Other(i) => i as i64,
        _ => cancellation_index(a),
    };
    json!({ "response": response, "checkboxChecked": check.is_some_and(|c| c.is_active()) })
}

/// showMessageBoxSync: blocks until the box is answered.
#[cfg(target_os = "linux")]
pub fn message<R: Runtime>(app: &AppHandle<R>, a: &Value) -> sync::Result {
    use gtk::prelude::*;
    let (d, check) = gtk_message(app, a);
    let debug = std::env::var_os("RIDE_TAURI_DEBUG").is_some();
    if debug {
        eprintln!("[dialog] message box running");
    }
    #[cfg(feature = "ui-tests")]
    trace_message(a);
    let r = d.run();
    if debug {
        eprintln!("[dialog] message box answered {r:?}");
    }
    let answer = gtk_message_answer(a, r, check.as_ref());
    unsafe { d.destroy() };
    Ok(answer)
}

/// showMessageBox: shows the box and returns at once; `reply` gets the answer.
/// It does not run a nested loop, so the event loop keeps delivering events
/// and scripts to the webviews while the box is open. Call on the main thread.
#[cfg(target_os = "linux")]
pub fn message_async<R: Runtime>(app: &AppHandle<R>, a: &Value, reply: impl FnOnce(sync::Result) + 'static) {
    use gtk::prelude::*;
    let (d, check) = gtk_message(app, a);
    let options = a.clone();
    let reply = std::cell::RefCell::new(Some(reply));
    d.connect_response(move |d, r| {
        let Some(reply) = reply.borrow_mut().take() else { return };
        let answer = gtk_message_answer(&options, r, check.as_ref());
        unsafe { d.destroy() };
        reply(Ok(answer));
    });
    #[cfg(feature = "ui-tests")]
    trace_message(a);
    d.present();
}

/// showOpenDialog/showSaveDialog options: title, defaultPath, buttonLabel,
/// properties (openDirectory, multiSelections, showHiddenFiles), filters.
/// The chooser is transient for the window that asked.
#[cfg(target_os = "linux")]
fn gtk_file<R: Runtime>(app: &AppHandle<R>, a: &Value) -> gtk::FileChooserDialog {
    use gtk::prelude::*;
    let req = FileRequest::parse(a);
    let action = if req.save {
        gtk::FileChooserAction::Save
    } else if req.directory {
        gtk::FileChooserAction::SelectFolder
    } else {
        gtk::FileChooserAction::Open
    };
    let parent = parent(app, a);
    let d = gtk::FileChooserDialog::new(req.title, parent.as_ref(), action);
    d.add_button("_Cancel", gtk::ResponseType::Cancel);
    let ok = req.button_label.unwrap_or(if req.save { "_Save" } else { "_Open" });
    d.add_button(ok, gtk::ResponseType::Accept);
    d.set_default_response(gtk::ResponseType::Accept);
    d.set_modal(true);
    d.set_destroy_with_parent(true);
    // Escape and the close box answer as Cancel does, through `response`,
    // rather than destroying the chooser unanswered.
    d.connect_delete_event(|d, _| {
        d.response(gtk::ResponseType::DeleteEvent);
        gtk::glib::Propagation::Stop
    });
    d.set_select_multiple(req.multi);
    d.set_show_hidden(req.hidden);
    d.set_do_overwrite_confirmation(true);
    if let Some(p) = req.default_path {
        let path = std::path::Path::new(p);
        match default_target(path) {
            DefaultTarget::Directory(dir) => {
                d.set_current_folder(dir);
            }
            DefaultTarget::File { dir, name } => {
                if let Some(dir) = dir {
                    d.set_current_folder(dir);
                }
                if req.save {
                    if let Some(name) = name {
                        d.set_current_name(&name.to_string_lossy());
                    }
                } else {
                    d.set_filename(path);
                }
            }
        }
    }
    for f in &req.filters {
        let filter = gtk::FileFilter::new();
        filter.set_name(f.name);
        for ext in &f.extensions {
            filter.add_pattern(&gtk_pattern(ext));
        }
        d.add_filter(filter);
    }
    d
}

/// The chosen paths for a GTK response, or null when the chooser was cancelled.
#[cfg(target_os = "linux")]
fn gtk_file_answer(d: &gtk::FileChooserDialog, r: gtk::ResponseType) -> Value {
    use gtk::prelude::*;
    let paths: Vec<String> = d.filenames().into_iter().map(|p| p.to_string_lossy().into_owned()).collect();
    if r == gtk::ResponseType::Accept && !paths.is_empty() { json!(paths) } else { Value::Null }
}

/// showOpenDialogSync/showSaveDialogSync: blocks until the chooser is answered.
#[cfg(target_os = "linux")]
pub fn file<R: Runtime>(app: &AppHandle<R>, a: &Value) -> sync::Result {
    use gtk::prelude::*;
    let d = gtk_file(app, a);
    let r = d.run();
    let answer = gtk_file_answer(&d, r);
    unsafe { d.destroy() };
    Ok(answer)
}

/// showOpenDialog/showSaveDialog: shows the chooser and returns at once;
/// `reply` gets the chosen paths, or null. It does not run a nested loop, so
/// the event loop keeps delivering events and scripts to the webviews while
/// the chooser is open. Call on the main thread.
#[cfg(target_os = "linux")]
pub fn file_async<R: Runtime>(app: &AppHandle<R>, a: &Value, reply: impl FnOnce(sync::Result) + 'static) {
    use gtk::prelude::*;
    let d = gtk_file(app, a);
    let reply = std::cell::RefCell::new(Some(reply));
    d.connect_response(move |d, r| {
        let Some(reply) = reply.borrow_mut().take() else { return };
        let answer = gtk_file_answer(d, r);
        unsafe { d.destroy() };
        reply(Ok(answer));
    });
    d.present();
}

/// The task dialogs open now, as (owner window, dialog window) handles.
#[cfg(windows)]
static TASK_DIALOGS: std::sync::Mutex<Vec<(isize, isize)>> = std::sync::Mutex::new(Vec::new());

/// The open task dialog that `owner` owns, if any.
#[cfg(all(windows, feature = "ui-tests"))]
pub(crate) fn task_dialog_of(owner: isize) -> Option<isize> {
    TASK_DIALOGS.lock().unwrap().iter().find(|(o, _)| *o == owner).map(|(_, d)| *d)
}

/// The task dialog button id for showMessageBox button `i`, clear of IDOK,
/// IDCANCEL and the other common ids.
#[cfg(windows)]
pub(crate) const TASK_BUTTON_FIRST: i32 = 100;

#[cfg(windows)]
fn owner_hwnd<R: Runtime>(app: &AppHandle<R>, a: &Value) -> isize {
    parent_window(app, a).and_then(|w| w.hwnd().ok()).map_or(0, |h| h.0 as isize)
}

/// showMessageBox as a task dialog, as Electron does on Windows: title in
/// the caption, message as the main instruction, detail as the content,
/// checkboxLabel as the verification checkbox. Closing the dialog (Escape,
/// the close box) answers cancelId. Returns when the dialog is answered; the
/// dialog runs its own message loop on the calling thread.
#[cfg(windows)]
fn task_dialog(owner: isize, a: &Value) -> sync::Result {
    use windows_sys::Win32::Foundation::{HWND, LPARAM, S_OK, WPARAM};
    use windows_sys::Win32::UI::Controls::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::IDCANCEL;
    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    /// What the callback needs; it outlives the TaskDialogIndirect call that uses it.
    struct Shown<'a> {
        owner: isize,
        #[cfg_attr(not(feature = "ui-tests"), allow(dead_code))]
        options: &'a Value,
    }
    unsafe extern "system" fn track(hwnd: HWND, msg: u32, _: WPARAM, _: LPARAM, data: isize) -> i32 {
        let shown = unsafe { &*(data as *const Shown) };
        match msg as TASKDIALOG_NOTIFICATIONS {
            TDN_CREATED => {
                TASK_DIALOGS.lock().unwrap().push((shown.owner, hwnd as isize));
                // The box can be answered through task_dialog_of from here on.
                #[cfg(feature = "ui-tests")]
                trace_message(shown.options);
            }
            TDN_DESTROYED => TASK_DIALOGS.lock().unwrap().retain(|(_, d)| *d != hwnd as isize),
            _ => {}
        }
        S_OK
    }
    let labels: Vec<Vec<u16>> = buttons(a).iter().map(|b| wide(b)).collect();
    let tbuttons: Vec<TASKDIALOG_BUTTON> = labels
        .iter()
        .enumerate()
        .map(|(i, l)| TASKDIALOG_BUTTON { nButtonID: TASK_BUTTON_FIRST + i as i32, pszButtonText: l.as_ptr() })
        .collect();
    let title = wide(s(a, "title").unwrap_or("Tauride"));
    let main = s(a, "message").map(wide);
    let detail = s(a, "detail").map(wide);
    let check = s(a, "checkboxLabel").map(wide);

    let mut c: TASKDIALOGCONFIG = unsafe { std::mem::zeroed() };
    c.cbSize = std::mem::size_of::<TASKDIALOGCONFIG>() as u32;
    c.hwndParent = owner as HWND;
    c.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW;
    if a.get("checkboxChecked").and_then(Value::as_bool).unwrap_or(false) {
        c.dwFlags |= TDF_VERIFICATION_FLAG_CHECKED;
    }
    c.pszWindowTitle = title.as_ptr();
    c.Anonymous1.pszMainIcon = match s(a, "type") {
        Some("error") => TD_ERROR_ICON,
        Some("warning") => TD_WARNING_ICON,
        Some("info" | "question") => TD_INFORMATION_ICON,
        _ => std::ptr::null(),
    };
    c.pszMainInstruction = main.as_ref().map_or(std::ptr::null(), |m| m.as_ptr());
    c.pszContent = detail.as_ref().map_or(std::ptr::null(), |d| d.as_ptr());
    c.cButtons = tbuttons.len() as u32;
    c.pButtons = tbuttons.as_ptr();
    c.nDefaultButton = TASK_BUTTON_FIRST + a.get("defaultId").and_then(Value::as_u64).unwrap_or(0) as i32;
    c.pszVerificationText = check.as_ref().map_or(std::ptr::null(), |v| v.as_ptr());
    let shown = Shown { owner, options: a };
    c.pfCallback = Some(track);
    c.lpCallbackData = &shown as *const Shown as isize;

    let (mut pressed, mut checked) = (0i32, 0i32);
    let hr = unsafe { TaskDialogIndirect(&c, &mut pressed, std::ptr::null_mut(), &mut checked) };
    if hr < 0 {
        return Err(sync::err("EIO", format!("TaskDialogIndirect failed: {hr:#x}")));
    }
    let cancel = cancellation_index(a);
    let response = match pressed {
        IDCANCEL => cancel,
        n if n >= TASK_BUTTON_FIRST => (n - TASK_BUTTON_FIRST) as i64,
        _ => cancel,
    };
    Ok(json!({ "response": response, "checkboxChecked": checked != 0 }))
}

/// showMessageBoxSync: blocks until the box is answered.
#[cfg(windows)]
pub fn message<R: Runtime>(app: &AppHandle<R>, a: &Value) -> sync::Result {
    task_dialog(owner_hwnd(app, a), a)
}

/// showMessageBox: shows the box on its own thread and returns at once;
/// `reply` gets the answer on that thread. The dialog's message loop runs
/// there, so the event loop keeps delivering events and scripts to the
/// webviews while the box is open. The owner window is still disabled
/// while the box is open, as for a box on the main thread.
#[cfg(windows)]
pub fn message_async<R: Runtime>(app: &AppHandle<R>, a: &Value, reply: impl FnOnce(sync::Result) + Send + 'static) {
    let owner = owner_hwnd(app, a);
    let options = a.clone();
    std::thread::spawn(move || reply(task_dialog(owner, &options)));
}

/// showOpenDialog/showSaveDialog through the common item dialogs (Windows)
/// or NSOpenPanel/NSSavePanel (macOS), via rfd. Neither has a counterpart to
/// buttonLabel or showHiddenFiles.
#[cfg(any(windows, target_os = "macos"))]
pub fn file<R: Runtime>(app: &AppHandle<R>, a: &Value) -> sync::Result {
    let req = FileRequest::parse(a);
    let mut d = rfd::FileDialog::new();
    if let Some(w) = parent_window(app, a) {
        d = d.set_parent(&w);
    }
    if let Some(t) = req.title {
        d = d.set_title(t);
    }
    if let Some(p) = req.default_path {
        match default_target(std::path::Path::new(p)) {
            DefaultTarget::Directory(dir) => d = d.set_directory(dir),
            DefaultTarget::File { dir, name } => {
                if let Some(dir) = dir {
                    d = d.set_directory(dir);
                }
                if let Some(name) = name {
                    d = d.set_file_name(name.to_string_lossy());
                }
            }
        }
    }
    for f in &req.filters {
        d = d.add_filter(f.name.unwrap_or(""), &f.extensions);
    }
    let paths = if req.save {
        d.save_file().map(|p| vec![p])
    } else if req.directory {
        if req.multi { d.pick_folders() } else { d.pick_folder().map(|p| vec![p]) }
    } else if req.multi {
        d.pick_files()
    } else {
        d.pick_file().map(|p| vec![p])
    };
    Ok(match paths {
        Some(p) if !p.is_empty() => json!(p.iter().map(|p| p.to_string_lossy()).collect::<Vec<_>>()),
        _ => Value::Null,
    })
}

/// showMessageBox as an NSAlert: message as the bold text, detail below it,
/// checkboxLabel as the suppression checkbox. Return and Escape answer
/// defaultId and cancelId.
#[cfg(target_os = "macos")]
fn mac_alert(a: &Value) -> Result<objc2::rc::Retained<objc2_app_kit::NSAlert>, Value> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSAlert, NSAlertStyle};
    use objc2_foundation::NSString;
    let mtm = MainThreadMarker::new().ok_or_else(|| sync::err("EIO", "message boxes must run on the main thread"))?;
    let labels = buttons(a);
    let default = a.get("defaultId").and_then(Value::as_u64).unwrap_or(0) as usize;
    let cancel = a.get("cancelId").and_then(Value::as_i64);
    let alert = NSAlert::new(mtm);
    alert.setAlertStyle(match s(a, "type") {
        Some("error" | "warning") => NSAlertStyle::Critical,
        _ => NSAlertStyle::Informational,
    });
    // macOS has no title bar on alerts: the title heads the message when
    // there is no separate message.
    let main = s(a, "message").or_else(|| s(a, "title")).unwrap_or("");
    alert.setMessageText(&NSString::from_str(main));
    if let Some(d) = s(a, "detail") {
        alert.setInformativeText(&NSString::from_str(d));
    }
    for (i, l) in labels.iter().enumerate() {
        let b = alert.addButtonWithTitle(&NSString::from_str(l));
        b.setKeyEquivalent(&NSString::from_str(if i == default {
            "\r"
        } else if Some(i as i64) == cancel {
            "\u{1b}"
        } else {
            ""
        }));
    }
    if let Some(c) = s(a, "checkboxLabel") {
        alert.setShowsSuppressionButton(true);
        if let Some(b) = alert.suppressionButton() {
            b.setTitle(&NSString::from_str(c));
            b.setState(if a.get("checkboxChecked").and_then(Value::as_bool).unwrap_or(false) { 1 } else { 0 });
        }
    }
    Ok(alert)
}

#[cfg(target_os = "macos")]
pub fn message<R: Runtime>(_app: &AppHandle<R>, a: &Value) -> sync::Result {
    use objc2_app_kit::NSAlertFirstButtonReturn;
    let alert = mac_alert(a)?;
    #[cfg(feature = "ui-tests")]
    trace_message(a);
    let r = alert.runModal();
    let response = if r >= NSAlertFirstButtonReturn { (r - NSAlertFirstButtonReturn) as i64 }
        else { cancellation_index(a) };
    let checked = alert.suppressionButton().is_some_and(|b| b.state() == 1);
    Ok(json!({ "response": response, "checkboxChecked": checked }))
}

#[cfg(target_os = "macos")]
pub fn message_async<R: Runtime>(window: &tauri::WebviewWindow<R>, options: &Value,
    reply: impl FnOnce(sync::Result) + 'static) {
    use std::{cell::RefCell, rc::Rc};
    use objc2_app_kit::{NSAlertFirstButtonReturn, NSWindow};
    let alert = match mac_alert(options) {
        Ok(alert) => alert,
        Err(error) => { reply(Err(error)); return; }
    };
    let pointer = match window.ns_window() {
        Ok(pointer) => pointer,
        Err(error) => { reply(Err(sync::err("EIO", error.to_string()))); return; }
    };
    let parent = unsafe { &*(pointer as *const NSWindow) };
    let retained = Rc::new(RefCell::new(Some(alert.clone())));
    let cancel = cancellation_index(options);
    let callback = RefCell::new(Some(reply));
    let completion = block2::RcBlock::new(move |result| {
        let alert = retained.borrow_mut().take().expect("native alert completes once");
        let response = if result >= NSAlertFirstButtonReturn { (result - NSAlertFirstButtonReturn) as i64 } else { cancel };
        let checked = alert.suppressionButton().is_some_and(|button| button.state() == 1);
        if let Some(reply) = callback.borrow_mut().take() {
            reply(Ok(json!({ "response": response, "checkboxChecked": checked })));
        }
    });
    #[cfg(feature = "ui-tests")]
    trace_message(options);
    alert.beginSheetModalForWindow_completionHandler(parent, Some(&completion));
}

#[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
pub fn message<R: Runtime>(_app: &AppHandle<R>, _a: &Value) -> sync::Result {
    Err(sync::err("ENOSYS", "native message boxes are only implemented on Linux, macOS and Windows"))
}

#[cfg(not(any(target_os = "linux", windows, target_os = "macos")))]
pub fn file<R: Runtime>(_app: &AppHandle<R>, _a: &Value) -> sync::Result {
    Err(sync::err("ENOSYS", "native file dialogs are only implemented on Linux, macOS and Windows"))
}

#[cfg(all(test, any(target_os = "linux", windows, target_os = "macos")))]
mod option_tests {
    use super::*;
    use tauri::test::{mock_app, MockRuntime};
    use tauri::{WebviewUrl, WebviewWindowBuilder};

    fn window(app: &tauri::App<MockRuntime>, label: &str) {
        WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into())).build().unwrap();
    }

    #[test]
    fn a_string_option_must_be_present_and_not_empty() {
        let a = json!({ "title": "T", "empty": "", "number": 4 });
        assert_eq!(s(&a, "title"), Some("T"));
        assert_eq!(s(&a, "empty"), None);
        assert_eq!(s(&a, "number"), None);
        assert_eq!(s(&a, "absent"), None);
    }

    #[test]
    fn buttons_default_to_ok() {
        assert_eq!(buttons(&json!({})), vec!["OK"]);
        assert_eq!(buttons(&json!({ "buttons": [] })), vec!["OK"]);
        assert_eq!(buttons(&json!({ "buttons": [1, null] })), vec!["OK"]);
        assert_eq!(buttons(&json!({ "buttons": "Yes" })), vec!["OK"]);
    }

    #[test]
    fn buttons_keep_their_order_and_drop_non_strings() {
        assert_eq!(buttons(&json!({ "buttons": ["Save", 3, "Don't save", "Cancel"] })), vec!["Save", "Don't save", "Cancel"]);
    }

    #[test]
    fn the_parent_is_the_window_named_or_the_main_window() {
        let app = mock_app();
        window(&app, "main");
        window(&app, "w1000001");
        let label = |a: Value| parent_window(app.handle(), &a).map(|w| w.label().to_owned());
        assert_eq!(label(json!({})), Some("main".into()));
        assert_eq!(label(json!({ "window": 1000001 })), Some("w1000001".into()));
        // A window that has gone falls back to the main window.
        assert_eq!(label(json!({ "window": 2000001 })), Some("main".into()));
    }

    #[test]
    fn without_a_main_window_there_is_no_parent() {
        let app = mock_app();
        assert!(parent_window(app.handle(), &json!({})).is_none());
    }
}

#[cfg(all(test, feature = "ui-tests"))]
mod tests {
    use super::*;

    #[test]
    fn message_trace_whitelists_modal_options_and_preserves_diagnostic_text() {
        let trace = message_trace(&json!({
            "window": 7, "type": "error", "title": "Startup", "message": "Unable to connect",
            "detail": "Interpreter exited\nwith status 1", "buttons": ["Retry", "Cancel"],
            "defaultId": 0, "cancelId": 1, "password": "never log", "environment": { "SECRET": "never log" }
        }));
        assert_eq!(trace, json!({
            "window": 7, "type": "error", "title": "Startup", "message": "Unable to connect",
            "detail": "Interpreter exited\nwith status 1", "buttons": ["Retry", "Cancel"], "defaultId": 0, "cancelId": 1
        }));
        assert!(!trace.to_string().contains("never log"));
        assert_eq!(message_trace(&json!({}))["buttons"], json!(["OK"]));
    }

    #[test]
    fn message_trace_bounds_unicode_and_serialized_control_characters() {
        let trace = message_trace(&json!({
            "title": "⍳".repeat(1000), "type": "error".repeat(100),
            "message": "\u{1}".repeat(10000), "detail": "⍺".repeat(10000),
            "buttons": vec!["x".repeat(1000); 20],
            "window": "unexpected".repeat(10000)
        }));
        assert!(trace["title"].as_str().unwrap().len() <= 259);
        assert!(trace["message"].as_str().unwrap().len() <= 1027);
        assert!(trace["detail"].as_str().unwrap().len() <= 1027);
        assert_eq!(trace["buttons"].as_array().unwrap().len(), 8);
        assert!(trace["buttons"].as_array().unwrap().iter().all(|button| button.as_str().unwrap().len() <= 67));
        assert!(trace["window"].is_null());
        assert!(trace.to_string().len() < 16000);
        assert!(!trace.to_string().contains('\n'));
    }
}

#[cfg(test)]
mod cancellation_tests {
    use super::*;

    #[test]
    fn cancellation_never_turns_a_negative_index_into_the_first_button() {
        assert_eq!(cancellation_index(&serde_json::json!({ "cancelId": -1 })), -1);
        assert_eq!(cancellation_index(&serde_json::json!({ "cancelId": 2 })), 2);
        assert_eq!(cancellation_index(&serde_json::json!({})), 0);
    }
}

#[cfg(all(test, any(target_os = "linux", windows, target_os = "macos")))]
mod request_tests {
    use super::*;
    use serde_json::json;
    use std::ffi::OsStr;
    use std::path::Path;

    #[test]
    fn open_request_maps_electron_properties() {
        let a = json!({
            "title": "Open", "buttonLabel": "Choose", "defaultPath": "/x",
            "properties": ["openFile", "multiSelections", "showHiddenFiles"],
            "filters": [{ "name": "APL", "extensions": ["apl", "dyalog"] }, { "extensions": ["*"] }],
        });
        let r = FileRequest::parse(&a);
        assert!(!r.save && r.multi && r.hidden && !r.directory);
        assert_eq!((r.title, r.button_label, r.default_path), (Some("Open"), Some("Choose"), Some("/x")));
        assert_eq!(r.filters.len(), 2);
        assert_eq!((r.filters[0].name, r.filters[0].extensions.clone()), (Some("APL"), vec!["apl", "dyalog"]));
        assert_eq!((r.filters[1].name, r.filters[1].extensions.clone()), (None, vec!["*"]));
    }

    #[test]
    fn missing_or_empty_options_are_defaults() {
        let a = json!({ "title": "", "defaultPath": "", "properties": "bad", "filters": 3 });
        let r = FileRequest::parse(&a);
        assert!(!r.save && !r.multi && !r.hidden && !r.directory);
        assert_eq!((r.title, r.button_label, r.default_path), (None, None, None));
        assert!(r.filters.is_empty());
        assert!(FileRequest::parse(&json!({ "save": true })).save);
        assert!(FileRequest::parse(&json!({ "properties": ["openDirectory"] })).directory);
    }

    #[test]
    fn non_string_filter_entries_are_ignored() {
        let a = json!({ "filters": [{ "name": 4, "extensions": ["a", 1, null, "b"] }] });
        let r = FileRequest::parse(&a);
        assert_eq!((r.filters[0].name, r.filters[0].extensions.clone()), (None, vec!["a", "b"]));
    }

    #[test]
    fn default_path_directory_file_and_missing_parent() {
        let dir = std::env::temp_dir();
        assert_eq!(default_target(&dir), DefaultTarget::Directory(&dir));
        let file = dir.join("tauride-no-such-file.txt");
        assert_eq!(
            default_target(&file),
            DefaultTarget::File { dir: Some(dir.as_path()), name: Some(OsStr::new("tauride-no-such-file.txt")) }
        );
        let orphan = dir.join("tauride-no-such-dir").join("f.txt");
        assert_eq!(default_target(&orphan), DefaultTarget::File { dir: None, name: Some(OsStr::new("f.txt")) });
        assert!(matches!(default_target(Path::new("")), DefaultTarget::File { dir: None, name: None }));
    }

    #[test]
    fn buttons_default_to_ok_and_skip_non_strings() {
        assert_eq!(buttons(&json!({})), vec!["OK"]);
        assert_eq!(buttons(&json!({ "buttons": [] })), vec!["OK"]);
        assert_eq!(buttons(&json!({ "buttons": ["Yes", 1, "No"] })), vec!["Yes", "No"]);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn gtk_patterns_add_the_wildcard_prefix() {
        assert_eq!(gtk_pattern("apl"), "*.apl");
        assert_eq!(gtk_pattern("*"), "*");
    }
}
