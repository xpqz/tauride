use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;

fn parent<R: Runtime>(app: &AppHandle<R>, options: &Value) -> Result<Option<tauri::WebviewWindow<R>>, String> {
    if let Some(id) = options.get("window").and_then(Value::as_u64) {
        return app.get_webview_window(&crate::win::label_of(id as u32)).map(Some)
            .ok_or_else(|| "Native dialog owner is no longer available".into());
    }
    Ok(app.get_webview_window("main"))
}

fn text<'a>(options: &'a Value, key: &str) -> &'a str {
    options.get(key).and_then(Value::as_str).unwrap_or("")
}

#[cfg_attr(target_os = "linux", allow(dead_code))]
fn simple_buttons(options: &Value) -> Option<Vec<String>> {
    let labels: Vec<String> = options.get("buttons").and_then(Value::as_array)
        .map(|values| values.iter().filter_map(Value::as_str).map(String::from).collect())
        .unwrap_or_else(|| vec!["OK".into()]);
    if options.get("checkboxLabel").is_some() || options.get("checkboxChecked").is_some()
        || options.get("defaultId").is_some_and(|id| id.as_u64() != Some(0)) {
        return None;
    }
    #[cfg(target_os = "macos")]
    if labels.len() == 2 && labels[1] != "Cancel" {
        // rfd custom buttons do not assign Escape; AppKit only recognizes Cancel.
        return None;
    }
    match labels.len() {
        1 if options.get("cancelId").is_none_or(|id| id.as_i64() == Some(0)) => Some(labels),
        2 if labels[0] != labels[1] && options.get("cancelId").and_then(Value::as_i64) == Some(1) => Some(labels),
        _ => None,
    }
}

#[tauri::command]
pub async fn native_message<R: Runtime>(app: AppHandle<R>, options: Value) -> Result<Value, String> {
    let owner = parent(&app, &options)?;
    // On Linux every box is Tauride's own GTK box: tauri-plugin-dialog's has no
    // parent window, so the window manager places it on the screen, not on
    // the window that asked.
    #[cfg(target_os = "linux")]
    let simple: Option<Vec<String>> = None;
    #[cfg(not(target_os = "linux"))]
    let simple = simple_buttons(&options);
    let Some(labels) = simple else {
        let (tx, rx) = oneshot::channel();
        let handle = app.clone();
        app.run_on_main_thread(move || {
            #[cfg(target_os = "macos")]
            {
                match parent(&handle, &options) {
                    Ok(Some(window)) => crate::dialog::message_async(&window, &options, move |result| {
                        let _ = tx.send(result.map_err(|error| error.to_string()));
                    }),
                    Ok(None) => { let _ = tx.send(Err("Native dialog owner is no longer available".into())); },
                    Err(error) => { let _ = tx.send(Err(error)); }
                }
            }
            #[cfg(target_os = "linux")]
            {
                match parent(&handle, &options) {
                    Ok(_) => crate::dialog::message_async(&handle, &options, move |result| {
                        let _ = tx.send(result.map_err(|error| error.to_string()));
                    }),
                    Err(error) => { let _ = tx.send(Err(error)); }
                }
            }
            #[cfg(windows)]
            {
                match parent(&handle, &options) {
                    Ok(_) => crate::dialog::message_async(&handle, &options, move |result| {
                        let _ = tx.send(result.map_err(|error| error.to_string()));
                    }),
                    Err(error) => { let _ = tx.send(Err(error)); }
                }
            }
            #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
            {
                let result = parent(&handle, &options).and_then(|_| crate::dialog::message(&handle, &options).map_err(|error| error.to_string()));
                let _ = tx.send(result);
            }
        }).map_err(|error| error.to_string())?;
        return rx.await.map_err(|_| "Native dialog closed without a response".to_string())?;
    };
    let mut content = text(&options, "message").to_string();
    if !text(&options, "detail").is_empty() { content.push_str(&format!("\n\n{}", text(&options, "detail"))); }
    let buttons = if labels.len() == 1 { MessageDialogButtons::OkCustom(labels[0].clone()) }
        else { MessageDialogButtons::OkCancelCustom(labels[0].clone(), labels[1].clone()) };
    let kind = match text(&options, "type") {
        "error" => MessageDialogKind::Error,
        "warning" => MessageDialogKind::Warning,
        _ => MessageDialogKind::Info,
    };
    let mut dialog = app.dialog().message(content).title(text(&options, "title")).kind(kind).buttons(buttons);
    if let Some(window) = owner { dialog = dialog.parent(&window); }
    #[cfg(feature = "ui-tests")]
    crate::dialog::trace_message(&options);
    let (tx, rx) = oneshot::channel();
    dialog.show(move |accepted| { let _ = tx.send(accepted); });
    let accepted = rx.await.map_err(|_| "Native dialog closed without a response".to_string())?;
    Ok(json!({ "response": if accepted || labels.len() == 1 { 0 } else { 1 }, "checkboxChecked": false }))
}

#[cfg_attr(target_os = "linux", allow(dead_code))]
fn paths(paths: Option<Vec<FilePath>>) -> Result<Value, String> {
    match paths {
        Some(paths) if !paths.is_empty() => paths.into_iter().map(|path| {
            path.into_path().map(|path| path.to_string_lossy().into_owned()).map_err(|error| error.to_string())
        }).collect::<Result<Vec<_>, _>>().map(|paths| json!(paths)),
        _ => Ok(Value::Null),
    }
}

#[tauri::command]
pub async fn native_file<R: Runtime>(app: AppHandle<R>, options: Value) -> Result<Value, String> {
    pick(app, options).await
}

// On Linux every picker is Tauride's own GTK chooser, on the main thread
// and transient for the window that asked: tauri-plugin-dialog's runs GTK
// on a thread of its own and gives the chooser no parent.
#[cfg(target_os = "linux")]
async fn pick<R: Runtime>(app: AppHandle<R>, options: Value) -> Result<Value, String> {
    parent(&app, &options)?;
    #[cfg(feature = "ui-tests")]
    eprintln!("[ui-test-file] opening");
    let (tx, rx) = oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || match parent(&handle, &options) {
        Ok(_) => crate::dialog::file_async(&handle, &options, move |result| {
            let _ = tx.send(result.map_err(|error| error.to_string()));
        }),
        Err(error) => { let _ = tx.send(Err(error)); }
    }).map_err(|error| error.to_string())?;
    rx.await.map_err(|_| "Native file picker closed without a response".to_string())?
}

#[cfg(not(target_os = "linux"))]
async fn pick<R: Runtime>(app: AppHandle<R>, options: Value) -> Result<Value, String> {
    let mut dialog = app.dialog().file().set_title(text(&options, "title"));
    if let Some(window) = parent(&app, &options)? { dialog = dialog.set_parent(&window); }
    let default_path = std::path::Path::new(text(&options, "defaultPath"));
    if !default_path.as_os_str().is_empty() {
        if default_path.is_dir() { dialog = dialog.set_directory(default_path); }
        else {
            if let Some(directory) = default_path.parent().filter(|path| !path.as_os_str().is_empty()) {
                dialog = dialog.set_directory(directory);
            }
            if let Some(name) = default_path.file_name() { dialog = dialog.set_file_name(name.to_string_lossy()); }
        }
    }
    for filter in options.get("filters").and_then(Value::as_array).into_iter().flatten() {
        let extensions: Vec<&str> = filter.get("extensions").and_then(Value::as_array).into_iter().flatten()
            .filter_map(Value::as_str).collect();
        dialog = dialog.add_filter(text(filter, "name"), &extensions);
    }
    let properties: Vec<&str> = options.get("properties").and_then(Value::as_array).into_iter().flatten()
        .filter_map(Value::as_str).collect();
    #[cfg(feature = "ui-tests")]
    eprintln!("[ui-test-file] opening");
    let (tx, rx) = oneshot::channel();
    let reply = move |selection| { let _ = tx.send(paths(selection)); };
    if options.get("save").and_then(Value::as_bool).unwrap_or(false) {
        dialog.save_file(move |path| reply(path.map(|path| vec![path])));
    } else if properties.contains(&"openDirectory") {
        if properties.contains(&"multiSelections") { dialog.pick_folders(reply); }
        else { dialog.pick_folder(move |path| reply(path.map(|path| vec![path]))); }
    } else if properties.contains(&"multiSelections") { dialog.pick_files(reply); }
    else { dialog.pick_file(move |path| reply(path.map(|path| vec![path]))); }
    rx.await.map_err(|_| "Native file picker closed without a response".to_string())?
}

/// The URL the OS may be asked to open for `url`, if any: the parsed form, so
/// that what is opened is what was judged and not another reading of the
/// same text. Links come from session output
/// and other text the interpreter supplies, and the OS opens a URL with
/// whatever is registered for it, applications included. So only what Ride
/// links to: web pages, mail addresses, and the local HTML pages of the
/// installed help.
fn openable(url: &str) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?;
    let allowed = match url.scheme() {
        "http" | "https" | "mailto" => true,
        "file" => {
            // Judged as the OS will read it, with percent escapes resolved. A
            // path that starts with two separators names a network share on
            // Windows, and a NUL ends the name early for whatever opens it.
            let path = percent_decoded(url.path());
            let local = path.starts_with(b"/")
                && !path.starts_with(b"//")
                && !path.contains(&b'\\')
                && !path.contains(&0);
            let html = std::path::Path::new(&*String::from_utf8_lossy(&path))
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
            local && html && matches!(url.host_str(), None | Some("" | "localhost"))
        }
        _ => false,
    };
    allowed.then(|| url.to_string())
}

fn percent_decoded(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let hex = |b: u8| (b as char).to_digit(16).map(|d| d as u8);
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let escape = (bytes[i] == b'%' && i + 2 < bytes.len())
            .then(|| hex(bytes[i + 1]).zip(hex(bytes[i + 2])))
            .flatten();
        match escape {
            Some((high, low)) => {
                out.push(high * 16 + low);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    out
}

#[tauri::command]
pub fn native_open<R: Runtime>(app: AppHandle<R>, target: String, kind: String) -> Result<(), String> {
    match kind.as_str() {
        "url" => {
            let Some(url) = openable(&target) else {
                eprintln!("tauride: not opened, as it is not a web, mail or local help URL: {target}");
                return Err(format!("Not opened: {target}"));
            };
            app.opener().open_url(url, None::<&str>)
        }
        "path" => app.opener().open_path(target, None::<&str>),
        "reveal" => app.opener().reveal_item_in_dir(target),
        _ => return Err("Unknown native opener operation".into()),
    }.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_mail_and_local_html_urls_are_opened() {
        for url in [
            "https://docs.dyalog.com/20.0/",
            "http://help.dyalog.com/latest/#Language/Symbols/Iota.htm",
            "HTTPS://dyalog.com",
            "mailto:support@dyalog.com",
            "file:///Users/me/Library/Application%20Support/Dyalog/docs/20.0/index.html",
            "file:///usr/local/share/dyalog/docs/20.0/language/iota.HTML#top",
            "file:///C:/Program%20Files/Dyalog/help/index.htm",
        ] {
            assert!(openable(url).is_some(), "{url}");
        }
        for url in [
            "file:///Applications/Calculator.app",
            "file:///Users/me/Downloads/run.command",
            "file:///tmp/page.html.app",
            "file://remote.example/share/index.html",
            "file:///%2F%2Fserver/share/index.html",
            "file:///%5C%5Cserver/share/index.html",
            "file:///C:/tools/run.exe%00.html",
            "file:///tmp/run.command%00.html",
            "smb://server/share",
            "ssh://host",
            "javascript:alert(1)",
            "x-apple.systempreferences:com.apple.preference.security",
            "/Applications/Calculator.app",
            "index.html",
            "",
        ] {
            assert_eq!(openable(url), None, "{url}");
        }
        // The parser folds the forms that name a network share into a local
        // path, and that reading is what is opened.
        for url in [
            "file:////server/share/index.html",
            "file:///\\\\server\\share\\index.html",
            "file://///server/share/index.html",
        ] {
            assert_eq!(openable(url).as_deref(), Some("file:///server/share/index.html"), "{url}");
        }
        assert_eq!(openable("HTTPS://dyalog.com").as_deref(), Some("https://dyalog.com/"));
    }

    #[test]
    fn rich_dialog_options_keep_the_platform_dialog() {
        for options in [
            json!({ "buttons": ["Yes", "No", "Cancel"], "cancelId": -1 }),
            json!({ "buttons": ["One", "Two", "Three", "Four"] }),
            json!({ "buttons": ["Same", "Same"], "cancelId": 1 }),
            json!({ "buttons": ["OK"], "checkboxLabel": "Remember" }),
            json!({ "buttons": ["OK"], "cancelId": -1 }),
            json!({ "buttons": ["Yes", "No"], "defaultId": 1, "cancelId": 1 }),
        ] { assert!(simple_buttons(&options).is_none()); }
        assert_eq!(simple_buttons(&json!({ "buttons": ["Continue", "Cancel"], "cancelId": 1 })), Some(vec!["Continue".into(), "Cancel".into()]));
        #[cfg(target_os = "macos")]
        assert!(simple_buttons(&json!({ "buttons": ["Yes", "No"], "cancelId": 1 })).is_none());
        #[cfg(not(target_os = "macos"))]
        assert_eq!(simple_buttons(&json!({ "buttons": ["Yes", "No"], "cancelId": 1 })), Some(vec!["Yes".into(), "No".into()]));
    }

    #[test]
    fn file_picker_results_preserve_spaces_and_cancellation() {
        assert_eq!(paths(None).unwrap(), Value::Null);
        assert_eq!(paths(Some(vec![])).unwrap(), Value::Null);
        assert_eq!(paths(Some(vec![std::path::PathBuf::from("/tmp/APL files/a.dws").into()])).unwrap(), json!(["/tmp/APL files/a.dws"]));
    }

    use tauri::test::{mock_app, MockRuntime};
    use tauri::{WebviewUrl, WebviewWindowBuilder};

    fn window(app: &tauri::App<MockRuntime>, label: &str) {
        WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into())).build().unwrap();
    }

    #[test]
    fn text_reads_a_string_option_or_nothing() {
        let options = json!({ "message": "Hello", "n": 3 });
        assert_eq!(text(&options, "message"), "Hello");
        assert_eq!(text(&options, "n"), "");
        assert_eq!(text(&options, "absent"), "");
    }

    #[test]
    fn a_plain_ok_box_keeps_the_simple_dialog() {
        assert_eq!(simple_buttons(&json!({})), Some(vec!["OK".into()]));
        assert_eq!(simple_buttons(&json!({ "buttons": ["Fine"], "cancelId": 0 })), Some(vec!["Fine".into()]));
        assert_eq!(simple_buttons(&json!({ "buttons": ["Fine"], "defaultId": 0 })), Some(vec!["Fine".into()]));
        // Entries that are not strings are not buttons.
        assert_eq!(simple_buttons(&json!({ "buttons": ["Fine", 3, null] })), Some(vec!["Fine".into()]));
    }

    #[test]
    fn options_the_simple_dialog_cannot_show_select_the_platform_dialog() {
        for options in [
            json!({ "buttons": [] }),
            json!({ "buttons": [3] }),
            json!({ "buttons": ["OK"], "defaultId": 1 }),
            json!({ "buttons": ["OK"], "checkboxChecked": true }),
            json!({ "buttons": ["OK"], "checkboxChecked": false }),
            json!({ "buttons": ["Yes", "No"], "cancelId": 0 }),
            json!({ "buttons": ["Yes", "No"] }),
            json!({ "buttons": ["Yes", "No"], "cancelId": 1, "defaultId": 1 }),
            json!({ "buttons": ["Yes", "No"], "cancelId": 1, "checkboxLabel": "Never ask" }),
        ] {
            assert!(simple_buttons(&options).is_none(), "{options}");
        }
    }

    #[test]
    fn a_default_button_of_zero_does_not_force_the_platform_dialog() {
        let options = json!({ "buttons": ["Continue", "Cancel"], "cancelId": 1, "defaultId": 0 });
        assert_eq!(simple_buttons(&options), Some(vec!["Continue".into(), "Cancel".into()]));
    }

    #[test]
    fn the_owner_is_the_window_the_options_name() {
        let app = mock_app();
        window(&app, "main");
        window(&app, "w1000001");
        let owner = |options: Value| parent(app.handle(), &options).map(|w| w.map(|w| w.label().to_owned()));
        assert_eq!(owner(json!({ "window": 1000001 })), Ok(Some("w1000001".into())));
        assert_eq!(owner(json!({ "window": 1 })), Ok(Some("main".into())));
        // Without an id the dialog belongs to the first session's window.
        assert_eq!(owner(json!({})), Ok(Some("main".into())));
        assert_eq!(owner(json!({ "window": "1000001" })), Ok(Some("main".into())), "an id that is not a number is none");
    }

    #[test]
    fn a_window_that_has_closed_cannot_own_a_dialog() {
        let app = mock_app();
        window(&app, "main");
        assert_eq!(
            parent(app.handle(), &json!({ "window": 2000001 })).map(|_| ()).unwrap_err(),
            "Native dialog owner is no longer available"
        );
    }

    #[test]
    fn without_any_window_a_dialog_has_no_owner() {
        let app = mock_app();
        assert!(parent(app.handle(), &json!({})).unwrap().is_none());
    }

    #[test]
    fn file_picker_results_that_are_not_local_files_are_errors() {
        let url = "https://example.com/a.dws".parse().unwrap();
        assert!(paths(Some(vec![tauri_plugin_dialog::FilePath::Url(url)])).is_err());
        // One bad entry spoils the result.
        let good = std::path::PathBuf::from("/tmp/ok.dws").into();
        let bad = tauri_plugin_dialog::FilePath::Url("https://example.com/b".parse().unwrap());
        assert!(paths(Some(vec![good, bad])).is_err());
    }

    #[test]
    fn file_picker_results_keep_their_order() {
        let list = vec![std::path::PathBuf::from("/b").into(), std::path::PathBuf::from("/a").into()];
        assert_eq!(paths(Some(list)).unwrap(), json!(["/b", "/a"]));
    }

    #[test]
    fn an_unknown_opener_kind_is_refused() {
        let app = mock_app();
        assert_eq!(
            native_open(app.handle().clone(), "x".into(), "launch".into()).unwrap_err(),
            "Unknown native opener operation"
        );
    }
}
