mod atomic_write;
mod default_app;
mod document_io;
mod export_io;
mod open_file;
mod text_codec;

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Emitter, Manager, Runtime, Url};

const APP_EXIT_REQUESTED_EVENT: &str = "tomark-app-exit-requested";
static APP_EXIT_CONFIRMED: AtomicBool = AtomicBool::new(false);

pub(crate) fn request_confirmed_app_exit(app: &tauri::AppHandle) {
    APP_EXIT_CONFIRMED.store(true, Ordering::SeqCst);
    app.exit(0);
}

fn is_app_entry_url(url: &Url, is_dev: bool, allowed_dev_url: Option<&Url>) -> bool {
    // WKWebView may briefly land on about:blank before the app entry URL.
    if url.scheme() == "about" {
        return matches!(url.path(), "" | "blank");
    }

    if !matches!(url.path(), "" | "/" | "/index.html") {
        return false;
    }

    match url.scheme() {
        "tauri" | "asset" => url.host_str() == Some("localhost"),
        "http" | "https"
            if matches!(url.host_str(), Some("tauri.localhost" | "asset.localhost")) =>
        {
            true
        }
        "http" | "https" if is_dev => matches_allowed_dev_url(url, allowed_dev_url),
        _ => false,
    }
}

fn matches_allowed_dev_url(url: &Url, allowed_dev_url: Option<&Url>) -> bool {
    let Some(allowed) = allowed_dev_url else {
        return false;
    };
    if allowed.scheme() != "http" && allowed.scheme() != "https" {
        return false;
    }
    url.scheme() == allowed.scheme()
        && url.host_str() == allowed.host_str()
        && url.port_or_known_default() == allowed.port_or_known_default()
}

fn navigation_guard<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            let allowed_dev_url = webview.app_handle().config().build.dev_url.as_ref();
            is_app_entry_url(url, cfg!(debug_assertions), allowed_dev_url)
        })
        .build()
}

fn should_prevent_app_exit(exit_confirmed: bool, has_windows: bool) -> bool {
    has_windows && !exit_confirmed
}

#[tauri::command]
fn confirm_app_exit(app: tauri::AppHandle) {
    request_confirmed_app_exit(&app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();

    // Single-instance must be registered first on Windows/Linux so subsequent
    // "Open with" launches forward argv into the running process.
    #[cfg(any(windows, target_os = "linux"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let files = open_file::collect_markdown_paths_from_args(argv.into_iter().skip(1));
            open_file::deliver_open_paths(&app, files);
        }));
    }

    builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(navigation_guard())
        .manage(open_file::PendingOpenFiles::default())
        .manage(open_file::WindowDocuments::default())
        .manage(open_file::AppExitGate::default())
        .invoke_handler(tauri::generate_handler![
            atomic_write::atomic_write_text_file,
            document_io::load_markdown_document,
            document_io::save_markdown_document,
            export_io::atomic_write_bytes_file,
            export_io::write_document_relative_image,
            export_io::read_export_image,
            export_io::write_html_export_bundle,
            export_io::poll_force_export_job,
            export_io::write_force_export_result,
            export_io::write_force_export_status,
            confirm_app_exit,
            open_file::acknowledge_open_file_listener,
            open_file::register_window_document,
            open_file::unregister_window_document,
            open_file::confirm_window_exit_ready,
            open_file::cancel_app_exit,
            default_app::request_default_document_app,
            default_app::request_default_markdown_app
        ]);

    #[cfg(feature = "wdio")]
    {
        builder = builder
            .plugin(tauri_plugin_wdio::init())
            .plugin(tauri_plugin_wdio_webdriver::init());
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    {
        builder = builder.setup(|app| {
            let files = open_file::collect_markdown_paths_from_args(std::env::args().skip(1));
            open_file::deliver_open_paths(app.handle(), files);
            Ok(())
        });
    }

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building tomark");

    app.run(|app_handle, event| match &event {
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        tauri::RunEvent::Opened { urls } => {
            let files = urls
                .iter()
                .filter_map(|url| url.to_file_path().ok())
                .collect::<Vec<_>>();
            open_file::deliver_open_paths(app_handle, files);
        }
        tauri::RunEvent::ExitRequested { api, .. } => {
            let exit_confirmed = APP_EXIT_CONFIRMED.swap(false, Ordering::SeqCst);
            let has_windows = !app_handle.webview_windows().is_empty();
            if should_prevent_app_exit(exit_confirmed, has_windows) {
                api.prevent_exit();
                let gate = app_handle.state::<open_file::AppExitGate>();
                gate.begin();
                let _ = app_handle.emit(APP_EXIT_REQUESTED_EVENT, ());
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_only_allows_the_app_entry() {
        assert!(is_app_entry_url(
            &Url::parse("tauri://localhost").unwrap(),
            false,
            None,
        ));
        assert!(is_app_entry_url(
            &Url::parse("tauri://localhost/").unwrap(),
            false,
            None,
        ));
        assert!(is_app_entry_url(
            &Url::parse("https://tauri.localhost/index.html#note").unwrap(),
            false,
            None,
        ));
        assert!(!is_app_entry_url(
            &Url::parse("https://example.com/").unwrap(),
            false,
            None,
        ));
        assert!(!is_app_entry_url(
            &Url::parse("tauri://localhost/other.md").unwrap(),
            false,
            None,
        ));
        assert!(is_app_entry_url(
            &Url::parse("https://asset.localhost/index.html").unwrap(),
            false,
            None,
        ));
        assert!(is_app_entry_url(
            &Url::parse("asset://localhost/").unwrap(),
            false,
            None,
        ));
        assert!(is_app_entry_url(
            &Url::parse("about:blank").unwrap(),
            false,
            None,
        ));
        assert!(!is_app_entry_url(
            &Url::parse("about:srcdoc").unwrap(),
            false,
            None,
        ));
    }

    #[test]
    fn navigation_allows_the_configured_dev_server_only_in_dev() {
        let allowed = Url::parse("http://localhost:1420/").unwrap();
        let url = Url::parse("http://localhost:1420/").unwrap();
        assert!(is_app_entry_url(&url, true, Some(&allowed)));
        assert!(!is_app_entry_url(&url, false, Some(&allowed)));
        assert!(!is_app_entry_url(
            &Url::parse("http://localhost:9999/").unwrap(),
            true,
            Some(&allowed),
        ));
    }

    #[test]
    fn navigation_allows_linked_worktree_dev_port() {
        let allowed = Url::parse("http://localhost:1422/").unwrap();
        assert!(is_app_entry_url(
            &Url::parse("http://localhost:1422/").unwrap(),
            true,
            Some(&allowed),
        ));
        assert!(is_app_entry_url(
            &Url::parse("http://127.0.0.1:1422/index.html").unwrap(),
            true,
            Some(&Url::parse("http://127.0.0.1:1422/").unwrap()),
        ));
        assert!(!is_app_entry_url(
            &Url::parse("http://localhost:1420/").unwrap(),
            true,
            Some(&allowed),
        ));
    }

    #[test]
    fn exit_is_guarded_only_while_a_window_can_confirm() {
        assert!(should_prevent_app_exit(false, true));
        assert!(!should_prevent_app_exit(true, true));
        assert!(!should_prevent_app_exit(false, false));
    }
}
