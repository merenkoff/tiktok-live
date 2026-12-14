// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.

//! WebView2 at the first start.
//!
//! The till draws in Microsoft Edge WebView2. The `setup.exe` and the `.msi`
//! bring it themselves (the bundler's bootstrapper), but the Microsoft Store
//! package cannot: an MSIX may not install another program. Windows 11 has
//! WebView2 built in; a Windows 10 that never got it would open the till onto
//! an error and close. So before the first window the till looks for it and,
//! where it is missing, asks once and installs it with Microsoft's own
//! Evergreen bootstrapper — per user, no administrator needed — then goes on.
//!
//! Asked, never silent: a Store program may not install software without the
//! person's consent. Untried on a real Windows 10 without WebView2 — the first
//! such machine is the check (TechDocs/POS_RELEASE_CHANNELS.md).

/// Microsoft's permanent link to the Evergreen bootstrapper
/// (`MicrosoftEdgeWebview2Setup.exe`, ~2 MB; it downloads the runtime itself).
#[cfg(target_os = "windows")]
const BOOTSTRAPPER_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

#[cfg(target_os = "windows")]
const TITLE: &str = "LiveShop POS";

#[cfg(not(target_os = "windows"))]
pub fn ensure() {}

#[cfg(target_os = "windows")]
pub fn ensure() {
    if tauri::webview_version().is_ok() {
        return;
    }

    let agreed = message(
        "Для роботи каси потрібен компонент Microsoft Edge WebView2, а на цьому комп'ютері його немає.\n\n\
         Встановити зараз? Потрібен інтернет, це займе хвилину-дві.",
        MB_OKCANCEL | MB_ICONINFORMATION,
    );
    if !agreed {
        std::process::exit(1);
    }

    if let Err(why) = install() {
        fail(&why);
    }
    if tauri::webview_version().is_err() {
        fail("інсталятор завершився, але компонент не з'явився");
    }
}

#[cfg(target_os = "windows")]
fn install() -> Result<(), String> {
    let bytes = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(120))
            .build()
            .map_err(|e| e.to_string())?;
        let response = client
            .get(BOOTSTRAPPER_URL)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("не вдалося завантажити інсталятор ({e})"))?;
        response
            .bytes()
            .await
            .map_err(|e| format!("не вдалося завантажити інсталятор ({e})"))
    })?;

    let path = std::env::temp_dir().join("MicrosoftEdgeWebview2Setup.exe");
    std::fs::write(&path, &bytes).map_err(|e| format!("не вдалося зберегти інсталятор ({e})"))?;

    let status = std::process::Command::new(&path)
        .args(["/silent", "/install"])
        .status()
        .map_err(|e| format!("не вдалося запустити інсталятор ({e})"))?;
    let _ = std::fs::remove_file(&path);

    if status.success() {
        Ok(())
    } else {
        Err(format!("інсталятор завершився з помилкою ({status})"))
    }
}

#[cfg(target_os = "windows")]
fn fail(why: &str) -> ! {
    message(
        &format!(
            "Не вдалося встановити Microsoft Edge WebView2: {why}.\n\n\
             Встановіть його вручну зі сторінки developer.microsoft.com/microsoft-edge/webview2 \
             (Evergreen Bootstrapper) і запустіть касу ще раз."
        ),
        MB_OK | MB_ICONERROR,
    );
    std::process::exit(1);
}

#[cfg(target_os = "windows")]
const MB_OK: u32 = 0x0;
#[cfg(target_os = "windows")]
const MB_OKCANCEL: u32 = 0x1;
#[cfg(target_os = "windows")]
const MB_ICONERROR: u32 = 0x10;
#[cfg(target_os = "windows")]
const MB_ICONINFORMATION: u32 = 0x40;

/// A plain system message box — there is no webview to draw anything else in.
/// True when the person pressed OK. Declared by hand, like `store_package` in
/// update.rs, so the crate gains no `windows` dependency for one call.
#[cfg(target_os = "windows")]
fn message(text: &str, kind: u32) -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hwnd: *mut std::ffi::c_void,
            text: *const u16,
            caption: *const u16,
            kind: u32,
        ) -> i32;
    }
    const IDOK: i32 = 1;
    let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (text, caption) = (wide(text), wide(TITLE));
    // SAFETY: both strings are NUL-terminated UTF-16 that outlive the call, and
    // a null owner window is allowed.
    unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), kind) == IDOK }
}
