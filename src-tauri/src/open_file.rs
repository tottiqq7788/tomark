use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, Manager, Runtime, State, Webview, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_fs::FsExt;

pub const OPEN_FILE_EVENT: &str = "tomark-open-file";
pub const MAIN_WINDOW_LABEL: &str = "main";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFilePayload {
    pub path: String,
}

/// Per-window pending open paths and readiness.
#[derive(Default)]
pub struct PendingOpenFiles {
    /// window_label -> queued absolute paths
    paths: Mutex<HashMap<String, Vec<String>>>,
    /// window labels that have acknowledged the open-file listener
    ready: Mutex<HashSet<String>>,
}

impl PendingOpenFiles {
    pub fn mark_ready(&self, label: &str) {
        if let Ok(mut ready) = self.ready.lock() {
            ready.insert(label.to_string());
        }
    }

    pub fn is_ready(&self, label: &str) -> bool {
        self.ready
            .lock()
            .map(|ready| ready.contains(label))
            .unwrap_or(false)
    }

    pub fn any_ready(&self) -> bool {
        self.ready
            .lock()
            .map(|ready| !ready.is_empty())
            .unwrap_or(false)
    }

    pub fn push(&self, label: &str, path: String) {
        if let Ok(mut paths) = self.paths.lock() {
            let entry = paths.entry(label.to_string()).or_default();
            if !entry.iter().any(|existing| existing == &path) {
                entry.push(path);
            }
        }
    }

    pub fn take_for(&self, label: &str) -> Vec<String> {
        self.paths
            .lock()
            .map(|mut paths| paths.remove(label).unwrap_or_default())
            .unwrap_or_default()
    }

    pub fn clear_window(&self, label: &str) {
        if let Ok(mut ready) = self.ready.lock() {
            ready.remove(label);
        }
        if let Ok(mut paths) = self.paths.lock() {
            paths.remove(label);
        }
    }
}

/// Maps window label -> optional absolute document path currently shown.
#[derive(Default)]
pub struct WindowDocuments {
    by_window: Mutex<HashMap<String, Option<String>>>,
}

impl WindowDocuments {
    pub fn set(&self, label: &str, path: Option<String>) {
        if let Ok(mut map) = self.by_window.lock() {
            map.insert(label.to_string(), path);
        }
    }

    pub fn remove(&self, label: &str) {
        if let Ok(mut map) = self.by_window.lock() {
            map.remove(label);
        }
    }

    pub fn find_window_for_path(&self, path: &str) -> Option<String> {
        let map = self.by_window.lock().ok()?;
        map.iter().find_map(|(label, open_path)| {
            open_path
                .as_ref()
                .filter(|p| p.as_str() == path)
                .map(|_| label.clone())
        })
    }

    pub fn ensure_window(&self, label: &str) {
        if let Ok(mut map) = self.by_window.lock() {
            map.entry(label.to_string()).or_insert(None);
        }
    }
}

/// Multi-window app-exit coordination.
#[derive(Default)]
pub struct AppExitGate {
    active: Mutex<bool>,
    ready: Mutex<HashSet<String>>,
}

impl AppExitGate {
    pub fn begin(&self) {
        if let Ok(mut active) = self.active.lock() {
            *active = true;
        }
        if let Ok(mut ready) = self.ready.lock() {
            ready.clear();
        }
    }

    pub fn cancel(&self) {
        if let Ok(mut active) = self.active.lock() {
            *active = false;
        }
        if let Ok(mut ready) = self.ready.lock() {
            ready.clear();
        }
    }

    pub fn is_active(&self) -> bool {
        self.active.lock().map(|v| *v).unwrap_or(false)
    }

    pub fn mark_ready(&self, label: &str) {
        if let Ok(mut ready) = self.ready.lock() {
            ready.insert(label.to_string());
        }
    }

    pub fn ready_count(&self) -> usize {
        self.ready.lock().map(|r| r.len()).unwrap_or(0)
    }
}

static DOC_WINDOW_SEQ: AtomicU64 = AtomicU64::new(1);

pub fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            lower == "md" || lower == "markdown"
        })
        .unwrap_or(false)
}

pub fn is_html_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            lower == "html" || lower == "htm"
        })
        .unwrap_or(false)
}

pub fn is_supported_document_path(path: &Path) -> bool {
    is_markdown_path(path) || is_html_path(path)
}

pub fn parse_path_arg(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return None;
    }

    if let Ok(url) = url::Url::parse(trimmed) {
        if url.scheme() == "file" {
            return url.to_file_path().ok();
        }
        // Skip non-file URLs (deep links, etc.).
        if url.scheme() != "file" && trimmed.contains("://") {
            return None;
        }
    }

    Some(PathBuf::from(trimmed))
}

pub fn collect_markdown_paths(raw_paths: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();

    for path in raw_paths {
        let Ok(canonical) = path.canonicalize() else {
            continue;
        };
        if !canonical.is_file() || !is_supported_document_path(&canonical) {
            continue;
        }
        if seen.insert(canonical.clone()) {
            out.push(canonical);
        }
    }

    out
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
pub fn collect_markdown_paths_from_args(args: impl IntoIterator<Item = String>) -> Vec<PathBuf> {
    let paths = args
        .into_iter()
        .filter_map(|arg| parse_path_arg(&arg))
        .collect::<Vec<_>>();
    collect_markdown_paths(paths)
}

fn allow_fs_path<R: Runtime>(app: &AppHandle<R>, path: &Path) {
    let _ = app.fs_scope().allow_file(path);
}

fn focus_window<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn emit_open_to_window<R: Runtime>(app: &AppHandle<R>, label: &str, path: String) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.emit(OPEN_FILE_EVENT, OpenFilePayload { path });
    }
}

fn next_doc_window_label() -> String {
    let seq = DOC_WINDOW_SEQ.fetch_add(1, Ordering::SeqCst);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("doc-{seq}-{nanos}")
}

fn create_document_window<R: Runtime>(app: &AppHandle<R>, label: &str) -> Result<(), String> {
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("tomark")
        .inner_size(1200.0, 800.0)
        .min_inner_size(800.0, 500.0)
        .resizable(true);

    #[cfg(target_os = "macos")]
    let builder = builder
        .hidden_title(true)
        .title_bar_style(tauri::TitleBarStyle::Overlay);

    #[cfg(windows)]
    let builder = builder.decorations(false);

    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

/// Deliver the first markdown path: focus existing same-path window, open in
/// cold-start main when no listener is ready, otherwise spawn a new window.
pub fn deliver_open_paths<R: Runtime>(app: &AppHandle<R>, files: Vec<PathBuf>) {
    let markdown = collect_markdown_paths(files);
    let Some(first) = markdown.into_iter().next() else {
        return;
    };

    allow_fs_path(app, &first);
    let path = first.to_string_lossy().to_string();

    let documents = app.state::<WindowDocuments>();
    if let Some(existing) = documents.find_window_for_path(&path) {
        focus_window(app, &existing);
        return;
    }

    let pending = app.state::<PendingOpenFiles>();
    let windows = app.webview_windows();

    // Cold start / no ready listener yet: queue for main window.
    if windows.is_empty() || !pending.any_ready() {
        pending.push(MAIN_WINDOW_LABEL, path);
        focus_window(app, MAIN_WINDOW_LABEL);
        return;
    }

    // Application already running with at least one ready window: new window.
    let label = next_doc_window_label();
    documents.set(&label, Some(path.clone()));
    pending.push(&label, path.clone());

    if let Err(error) = create_document_window(app, &label) {
        documents.remove(&label);
        pending.clear_window(&label);
        // Fallback: deliver to main so the open is not lost.
        pending.push(MAIN_WINDOW_LABEL, path.clone());
        if pending.is_ready(MAIN_WINDOW_LABEL) {
            emit_open_to_window(app, MAIN_WINDOW_LABEL, path);
        }
        focus_window(app, MAIN_WINDOW_LABEL);
        let _ = error;
        return;
    }

    focus_window(app, &label);
}

#[tauri::command]
pub fn acknowledge_open_file_listener(
    app: AppHandle,
    webview: Webview,
    pending: State<'_, PendingOpenFiles>,
    documents: State<'_, WindowDocuments>,
) -> Vec<String> {
    let label = webview.label().to_string();
    pending.mark_ready(&label);
    documents.ensure_window(&label);

    let queued = pending.take_for(&label);
    for path in &queued {
        let path_buf = PathBuf::from(path);
        allow_fs_path(&app, &path_buf);
        documents.set(&label, Some(path.clone()));
    }
    focus_window(&app, &label);
    queued
}

#[tauri::command]
pub fn register_window_document(
    webview: Webview,
    documents: State<'_, WindowDocuments>,
    path: Option<String>,
) {
    let label = webview.label().to_string();
    let normalized = path.and_then(|raw| {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return None;
        }
        PathBuf::from(trimmed)
            .canonicalize()
            .ok()
            .map(|p| p.to_string_lossy().to_string())
            .or_else(|| Some(trimmed.to_string()))
    });
    documents.set(&label, normalized);
}

#[tauri::command]
pub fn unregister_window_document(
    webview: Webview,
    documents: State<'_, WindowDocuments>,
    pending: State<'_, PendingOpenFiles>,
) {
    let label = webview.label().to_string();
    documents.remove(&label);
    pending.clear_window(&label);
}

#[tauri::command]
pub fn confirm_window_exit_ready(
    app: AppHandle,
    webview: Webview,
    gate: State<'_, AppExitGate>,
) {
    if !gate.is_active() {
        return;
    }
    gate.mark_ready(webview.label());
    let window_count = app.webview_windows().len();
    if window_count > 0 && gate.ready_count() >= window_count {
        gate.cancel();
        crate::request_confirmed_app_exit(&app);
    }
}

#[tauri::command]
pub fn cancel_app_exit(gate: State<'_, AppExitGate>) {
    gate.cancel();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir() -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("tomark-open-file-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn accepts_markdown_extensions_only() {
        assert!(is_markdown_path(Path::new("/tmp/a.md")));
        assert!(is_markdown_path(Path::new("/tmp/a.MD")));
        assert!(is_markdown_path(Path::new("/tmp/a.markdown")));
        assert!(!is_markdown_path(Path::new("/tmp/a.txt")));
        assert!(!is_markdown_path(Path::new("/tmp/a")));
        assert!(is_html_path(Path::new("/tmp/a.html")));
        assert!(is_html_path(Path::new("/tmp/a.HTM")));
        assert!(is_supported_document_path(Path::new("/tmp/a.html")));
        assert!(!is_supported_document_path(Path::new("/tmp/a.txt")));
    }

    #[test]
    fn parses_file_urls_and_skips_flags() {
        assert!(parse_path_arg("-f").is_none());
        assert!(parse_path_arg("--flag").is_none());
        assert_eq!(
            parse_path_arg("/tmp/note.md"),
            Some(PathBuf::from("/tmp/note.md"))
        );

        let url = url::Url::from_file_path("/tmp/note.md").unwrap();
        assert_eq!(
            parse_path_arg(url.as_str()),
            Some(PathBuf::from("/tmp/note.md"))
        );
        assert!(parse_path_arg("https://example.com/a.md").is_none());
    }

    #[test]
    fn collects_existing_markdown_files_and_dedupes() {
        let dir = temp_dir();
        let md = dir.join("note.md");
        let other = dir.join("note.txt");
        fs::write(&md, "# hi").unwrap();
        fs::write(&other, "x").unwrap();

        let paths =
            collect_markdown_paths(vec![md.clone(), other, md.clone(), dir.join("missing.md")]);
        assert_eq!(paths.len(), 1);
        assert_eq!(paths[0], md.canonicalize().unwrap());

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn pending_queue_is_per_window() {
        let pending = PendingOpenFiles::default();
        assert!(!pending.any_ready());
        pending.push("main", "/tmp/a.md".into());
        pending.push("main", "/tmp/a.md".into());
        pending.push("doc-1", "/tmp/b.md".into());
        assert_eq!(pending.take_for("main"), vec!["/tmp/a.md".to_string()]);
        assert_eq!(pending.take_for("doc-1"), vec!["/tmp/b.md".to_string()]);
        pending.mark_ready("main");
        assert!(pending.is_ready("main"));
        assert!(pending.any_ready());
        assert!(!pending.is_ready("doc-1"));
    }

    #[test]
    fn window_documents_find_same_path() {
        let docs = WindowDocuments::default();
        docs.set("main", Some("/tmp/a.md".into()));
        docs.set("doc-1", Some("/tmp/b.md".into()));
        assert_eq!(
            docs.find_window_for_path("/tmp/a.md").as_deref(),
            Some("main")
        );
        assert_eq!(
            docs.find_window_for_path("/tmp/b.md").as_deref(),
            Some("doc-1")
        );
        assert!(docs.find_window_for_path("/tmp/c.md").is_none());
    }
}
