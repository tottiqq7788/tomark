//! Request / guide setting tomark as the default handler for supported documents
//! (Markdown + HTML).
//!
//! Windows and Linux cannot silently change defaults; they open the system UI.
//! macOS uses NSWorkspace and may still show a system confirmation.

use tauri::{AppHandle, Runtime};

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultAppResult {
    pub ok: bool,
    pub message: String,
    pub opened_settings: bool,
}

#[cfg(target_os = "macos")]
fn app_bundle_path() -> Result<std::path::PathBuf, String> {
    let exe = std::env::current_exe().map_err(|err| format!("无法定位应用路径：{err}"))?;
    let mut bundle = exe;
    for _ in 0..4 {
        if bundle
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
        {
            return Ok(bundle);
        }
        if !bundle.pop() {
            break;
        }
    }
    Err("开发态或不完整安装包无法设置默认应用，请使用安装后的 .app".into())
}

#[cfg(target_os = "macos")]
fn set_default_for_uti(
    app_url: &objc2_foundation::NSURL,
    uti: &str,
) -> Result<(), String> {
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSError, NSString};
    use objc2_uniform_type_identifiers::UTType;
    use std::sync::{Arc, Condvar, Mutex};

    let Some(content_type) = UTType::typeWithIdentifier(&NSString::from_str(uti)) else {
        return Err(format!("系统不支持内容类型：{uti}"));
    };

    let pair = Arc::new((Mutex::new(None::<Result<(), String>>), Condvar::new()));
    let pair_clone = Arc::clone(&pair);

    let completion = RcBlock::new(move |error: *mut NSError| {
        let mut slot = pair_clone.0.lock().unwrap();
        if error.is_null() {
            *slot = Some(Ok(()));
        } else {
            // SAFETY: completion handler provides a valid NSError pointer when non-null.
            let err: Retained<NSError> = unsafe { Retained::retain(error).unwrap() };
            *slot = Some(Err(err.localizedDescription().to_string()));
        }
        pair_clone.1.notify_one();
    });

    let workspace = NSWorkspace::sharedWorkspace();
    workspace.setDefaultApplicationAtURL_toOpenContentType_completionHandler(
        app_url,
        &content_type,
        Some(&*completion),
    );

    let (lock, cvar) = &*pair;
    let mut guard = lock.lock().unwrap();
    while guard.is_none() {
        guard = cvar.wait(guard).unwrap();
    }
    guard.take().unwrap()
}

#[cfg(target_os = "macos")]
fn request_macos_default() -> DefaultAppResult {
    use objc2_foundation::{NSString, NSURL};

    let app_path = match app_bundle_path() {
        Ok(path) => path,
        Err(message) => {
            return DefaultAppResult {
                ok: false,
                message,
                opened_settings: false,
            };
        }
    };

    let path_str = app_path.to_string_lossy();
    let app_url = NSURL::fileURLWithPath(&NSString::from_str(path_str.as_ref()));

    const MARKDOWN_UTI: &str = "net.daringfireball.markdown";
    const HTML_UTI: &str = "public.html";

    let markdown = set_default_for_uti(&app_url, MARKDOWN_UTI);
    let html = set_default_for_uti(&app_url, HTML_UTI);

    match (markdown, html) {
        (Ok(()), Ok(())) => DefaultAppResult {
            ok: true,
            message: "已请求将 tomark 设为 Markdown 与 HTML 默认应用（系统可能仍需确认）"
                .into(),
            opened_settings: false,
        },
        (Ok(()), Err(html_err)) => DefaultAppResult {
            ok: false,
            message: format!("Markdown 已请求成功，但 HTML 失败：{html_err}"),
            opened_settings: false,
        },
        (Err(md_err), Ok(())) => DefaultAppResult {
            ok: false,
            message: format!("HTML 已请求成功，但 Markdown 失败：{md_err}"),
            opened_settings: false,
        },
        (Err(md_err), Err(html_err)) => DefaultAppResult {
            ok: false,
            message: format!("设置默认应用失败：Markdown：{md_err}；HTML：{html_err}"),
            opened_settings: false,
        },
    }
}

#[cfg(windows)]
fn request_windows_default() -> DefaultAppResult {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    match Command::new("cmd")
        .args(["/C", "start", "", "ms-settings:defaultapps"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    {
        Ok(_) => DefaultAppResult {
            ok: true,
            message: "已打开 Windows 默认应用设置，请搜索 .md 或 .html 并选择 tomark".into(),
            opened_settings: true,
        },
        Err(err) => DefaultAppResult {
            ok: false,
            message: format!("打开默认应用设置失败：{err}"),
            opened_settings: false,
        },
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn request_linux_default() -> DefaultAppResult {
    use std::process::Command;

    if Command::new("xdg-open")
        .arg("preferences://default-apps")
        .spawn()
        .is_ok()
    {
        return DefaultAppResult {
            ok: true,
            message: "已尝试打开系统默认应用设置，请将 .md / .html 关联到 tomark".into(),
            opened_settings: true,
        };
    }

    DefaultAppResult {
        ok: false,
        message: "请在系统设置中将 .md / .markdown / .html / .htm 的默认应用设为 tomark".into(),
        opened_settings: false,
    }
}

#[tauri::command]
pub fn request_default_document_app<R: Runtime>(_app: AppHandle<R>) -> DefaultAppResult {
    #[cfg(target_os = "macos")]
    {
        let _ = _app;
        return request_macos_default();
    }
    #[cfg(windows)]
    {
        let _ = _app;
        return request_windows_default();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = _app;
        return request_linux_default();
    }
    #[allow(unreachable_code)]
    {
        let _ = _app;
        DefaultAppResult {
            ok: false,
            message: "当前平台不支持自动设置默认应用".into(),
            opened_settings: false,
        }
    }
}

/// Backward-compatible alias used by older invoke sites during migration.
#[tauri::command]
pub fn request_default_markdown_app<R: Runtime>(app: AppHandle<R>) -> DefaultAppResult {
    request_default_document_app(app)
}
