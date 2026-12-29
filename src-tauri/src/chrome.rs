//! Login belongs to signed, system-installed Google Chrome. RAM never reads the
//! Chrome profile, supplies a password or opens a browser debugging channel.
use sha2::{Digest, Sha256};
use std::{path::Path, process::Command};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

const HOME: &str = "https://www.roblox.com/";
const LOGIN: &str = "https://www.roblox.com/login";
const ASSISTANT_FILES: &[(&str, &[u8])] = &[
    (
        "manifest.json",
        include_bytes!("../../chrome-login/manifest.json"),
    ),
    ("worker.js", include_bytes!("../../chrome-login/worker.js")),
    ("login.js", include_bytes!("../../chrome-login/login.js")),
];

fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let dir = path.parent().ok_or("assistant")?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| "assistant")?;
    file.write_all(data).map_err(|_| "assistant")?;
    file.persist(path).map_err(|_| "assistant")?;
    Ok(())
}

fn prepare_assistant(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|_| "assistant")?;
    for &(name, data) in ASSISTANT_FILES {
        write_atomic(&dir.join(name), data)?;
    }
    write_atomic(&dir.join("request.json"), b"{}")
}

fn login_request(dir: &Path, username: &str) -> Result<String, String> {
    if username.is_empty()
        || username.len() > 20
        || !username
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        return Ok(LOGIN.to_owned());
    }
    // Do not silently drop a profile's username on first use. RAM can offer
    // setup or retry without a name for an explicitly manual login.
    if !dir.exists() {
        return Err("setup-required".into());
    }
    for &(name, expected) in ASSISTANT_FILES {
        let actual = std::fs::read(dir.join(name)).map_err(|_| "assistant")?;
        if actual != expected {
            return Err("assistant".into());
        }
    }
    let mut nonce = [0u8; 16];
    getrandom::getrandom(&mut nonce).map_err(|_| "assistant")?;
    let token: String = nonce.iter().map(|byte| format!("{byte:02x}")).collect();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "assistant")?
        .as_millis() as u64;
    let request =
        serde_json::json!({ "username": username, "token": token, "expires": now + 90000 });
    write_atomic(&dir.join("request.json"), request.to_string().as_bytes())?;
    Ok(format!("{LOGIN}#ram={token}"))
}

struct Page {
    profile: String,
    url: String,
}

fn account_page(account_id: &str, destination: &str) -> Result<Page, String> {
    if account_id.trim().is_empty() {
        return Err("profile".into());
    }
    // Imported IDs can contain path separators. Only a fixed ASCII prefix and
    // a digest are used as the name of a Chrome profile.
    let key = format!("{:x}", Sha256::digest(account_id.as_bytes()));
    let profile = format!("RAM-{}", &key[..32]);
    let url = match destination {
        "login" => LOGIN.to_owned(),
        "setup" => "chrome://extensions/".to_owned(),
        "passwords" => "chrome://password-manager/passwords".to_owned(),
        "home" => HOME.to_owned(),
        id => {
            let place = id.parse::<u64>().map_err(|_| "place")?;
            if place == 0 || !id.bytes().all(|b| b.is_ascii_digit()) {
                return Err("place".into());
            }
            format!("{HOME}games/{place}")
        }
    };
    Ok(Page { profile, url })
}

fn command(exe: &Path, page: &Page) -> Command {
    // Keep Chrome's normal user data root for App-Bound Encryption eligibility.
    let mut cmd = Command::new(exe);
    cmd.arg(format!("--profile-directory={}", page.profile))
        .arg("--new-window")
        .arg(&page.url);
    cmd
}

#[cfg(windows)]
mod system {
    use std::{
        ffi::OsString,
        fs::{File, OpenOptions},
        mem::size_of,
        os::windows::{
            ffi::{OsStrExt, OsStringExt},
            fs::OpenOptionsExt,
            io::AsRawHandle,
        },
        path::{Path, PathBuf},
    };
    use windows::{
        core::{GUID, PCWSTR},
        Win32::{
            Foundation::{HANDLE, HWND},
            Security::{
                Cryptography::{CertGetNameStringW, CERT_NAME_SIMPLE_DISPLAY_TYPE},
                WinTrust::*,
            },
            System::Com::CoTaskMemFree,
            UI::Shell::{
                FOLDERID_ProgramFiles, FOLDERID_ProgramFilesX86, SHGetKnownFolderPath,
                KF_FLAG_DEFAULT,
            },
        },
    };

    fn program_files(id: &GUID) -> Option<PathBuf> {
        // SAFETY: SHGetKnownFolderPath transfers a NUL-terminated allocation
        // to the caller. Copy the UTF-16 name before returning the allocation.
        unsafe {
            let raw = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
            let path = OsString::from_wide(raw.as_wide());
            CoTaskMemFree(Some(raw.0.cast()));
            Some(path.into())
        }
    }

    fn signed_by_google(state: HANDLE) -> bool {
        // SAFETY: the trust state remains open throughout this lookup. All
        // provider pointers are borrowed and checked before dereferencing.
        unsafe {
            let provider = WTHelperProvDataFromStateData(state);
            if provider.is_null() {
                return false;
            }
            let signer = WTHelperGetProvSignerFromChain(provider, 0, false, 0);
            if signer.is_null() {
                return false;
            }
            let cert = WTHelperGetProvCertFromChain(signer, 0);
            if cert.is_null() || (*cert).pCert.is_null() {
                return false;
            }
            let mut name = [0u16; 128];
            let len = CertGetNameStringW(
                (*cert).pCert,
                CERT_NAME_SIMPLE_DISPLAY_TYPE,
                0,
                None,
                Some(&mut name),
            ) as usize;
            len > 1
                && len <= name.len()
                && name[..len - 1]
                    .iter()
                    .copied()
                    .eq("Google LLC".encode_utf16())
        }
    }

    pub(super) fn verified_file(exe: &Path) -> Result<File, String> {
        // Hold a read handle denying writes and deletion through CreateProcess.
        let file = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(exe)
            .map_err(|_| "changed")?;
        let wide: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut info = WINTRUST_FILE_INFO {
            cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32,
            pcwszFilePath: PCWSTR(wide.as_ptr()),
            hFile: HANDLE(file.as_raw_handle()),
            ..Default::default()
        };
        let mut data = WINTRUST_DATA {
            cbStruct: size_of::<WINTRUST_DATA>() as u32,
            dwUIChoice: WTD_UI_NONE,
            dwUnionChoice: WTD_CHOICE_FILE,
            Anonymous: WINTRUST_DATA_0 { pFile: &mut info },
            dwStateAction: WTD_STATEACTION_VERIFY,
            dwProvFlags: WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT | WTD_DISABLE_MD2_MD4,
            ..Default::default()
        };
        let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
        // SAFETY: info, file and wide outlive both calls. Only a zero return
        // indicates trust. Release the provider state even on verification failure.
        let valid = unsafe {
            let result = WinVerifyTrust(
                HWND::default(),
                &mut action,
                std::ptr::addr_of_mut!(data).cast(),
            );
            let valid = result == 0
                && !data.hWVTStateData.is_invalid()
                && signed_by_google(data.hWVTStateData);
            data.dwStateAction = WTD_STATEACTION_CLOSE;
            WinVerifyTrust(
                HWND::default(),
                &mut action,
                std::ptr::addr_of_mut!(data).cast(),
            );
            valid
        };
        if valid {
            Ok(file)
        } else {
            Err("changed".into())
        }
    }

    pub(super) fn installed_chrome() -> Result<(PathBuf, File), String> {
        // No PATH search, user-writable portable copy, registry command line
        // or renderer-selected executable.
        for id in [&FOLDERID_ProgramFiles, &FOLDERID_ProgramFilesX86] {
            let Some(root) = program_files(id) else {
                continue;
            };
            let exe = root.join(r"Google\Chrome\Application\chrome.exe");
            if !exe.is_file() {
                continue;
            }
            let canonical = exe.canonicalize().map_err(|_| "changed")?;
            let base = root.canonicalize().map_err(|_| "changed")?;
            if !canonical.starts_with(base) {
                return Err("changed".into());
            }
            let verified = verified_file(&exe)?;
            return Ok((exe, verified));
        }
        Err("missing".into())
    }
}

#[tauri::command]
pub async fn chrome_open() -> Result<(), String> {
    open_browser(Page {
        profile: "RAM-General".into(),
        url: HOME.to_owned(),
    })
    .await
}

#[tauri::command]
pub async fn chrome_open_account(
    app: tauri::AppHandle,
    account_id: String,
    destination: String,
    username: Option<String>,
) -> Result<(), String> {
    let mut page = account_page(&account_id, &destination)?;
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "profile")?
        .join("ChromeLoginAssistant")
        .join(&page.profile)
        .join("RAM Login");
    match destination.as_str() {
        "setup" => {
            let folder = dir.clone();
            crate::run_blocking(move || prepare_assistant(&folder)).await?;
            open_browser(page).await?;
            app.opener()
                .open_path(dir.display().to_string(), None::<&str>)
                .map_err(|_| "assistant".into())
        }
        "login" => {
            page.url =
                crate::run_blocking(move || login_request(&dir, username.as_deref().unwrap_or("")))
                    .await?;
            open_browser(page).await
        }
        _ => open_browser(page).await,
    }
}

#[cfg(windows)]
async fn open_browser(page: Page) -> Result<(), String> {
    crate::run_blocking(move || {
        let (exe, verified) = system::installed_chrome()?;
        let mut browser = command(&exe, &page)
            .current_dir(exe.parent().ok_or("missing")?)
            .spawn()
            .map_err(|_| "launch")?;
        drop(verified);
        // Chrome can delegate the window to a running process and exit normally.
        std::thread::sleep(std::time::Duration::from_millis(500));
        if browser
            .try_wait()
            .map_err(|_| "launch")?
            .is_some_and(|status| !status.success())
        {
            return Err("launch".into());
        }
        Ok(())
    })
    .await
}

#[cfg(not(windows))]
async fn open_browser(_: Page) -> Result<(), String> {
    Err("missing".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assistant_requests_are_local_short_lived_and_require_intact_scripts() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("RAM Login");
        assert_eq!(login_request(&dir, "Demo").unwrap_err(), "setup-required");
        assert_eq!(login_request(&dir, "").unwrap(), LOGIN);
        assert!(!dir.exists());
        prepare_assistant(&dir).unwrap();
        let first = login_request(&dir, "Demo").unwrap();
        let second = login_request(&dir, "Demo").unwrap();
        assert_ne!(first, second);
        let saved: serde_json::Value =
            serde_json::from_slice(&std::fs::read(dir.join("request.json")).unwrap()).unwrap();
        assert_eq!(saved["username"], "Demo");
        assert_eq!(saved.as_object().unwrap().len(), 3);
        assert!(saved["expires"].is_number());
        assert_eq!(
            second.strip_prefix("https://www.roblox.com/login#ram="),
            saved["token"].as_str()
        );
        std::fs::write(dir.join("worker.js"), "modified").unwrap();
        assert_eq!(login_request(&dir, "Demo").unwrap_err(), "assistant");
        assert_eq!(login_request(&dir, "").unwrap(), LOGIN);
    }

    #[test]
    fn login_and_game_use_the_same_chrome_profile_without_overriding_its_root() {
        let login = account_page("roblox-42", "login").unwrap();
        let game = account_page("roblox-42", "123").unwrap();
        assert_eq!(login.url, LOGIN);
        assert_eq!(game.url, "https://www.roblox.com/games/123");
        assert_eq!(login.profile, game.profile);
        let passwords = account_page("roblox-42", "passwords").unwrap();
        assert_eq!(login.profile, passwords.profile);
        assert_eq!(passwords.url, "chrome://password-manager/passwords");
        assert_ne!(
            login.profile,
            account_page("roblox-43", "home").unwrap().profile
        );
        let cmd = command(Path::new("chrome.exe"), &login);
        let args: Vec<_> = cmd.get_args().map(|s| s.to_str().unwrap()).collect();
        assert_eq!(
            args,
            [
                format!("--profile-directory={}", login.profile),
                "--new-window".into(),
                LOGIN.into()
            ]
        );
    }

    #[test]
    fn chrome_never_accepts_a_path_or_url_from_the_renderer() {
        let page = account_page("../Default", "home").unwrap();
        assert!(page.profile.starts_with("RAM-"));
        assert!(page.profile[4..].bytes().all(|b| b.is_ascii_hexdigit()));
        assert_eq!(page.url, HOME);
        assert!(account_page(" ", "login").is_err());
        for invalid in ["", "0", "+42", "123?x=1", "https://example.org", "--test"] {
            assert!(account_page("a", invalid).is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn chrome_rejects_an_unsigned_file() {
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("chrome.exe");
        std::fs::write(&fake, b"not chrome").unwrap();
        assert_eq!(system::verified_file(&fake).unwrap_err(), "changed");
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires system-installed Google Chrome"]
    fn verified_chrome_opens_a_disposable_local_profile() {
        let (exe, verified) = system::installed_chrome().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let page = account_page("test", "login").unwrap();
        let mut cmd = Command::new(exe);
        // Test only: never create or touch a personal Chrome profile.
        let result = cmd
            .args([
                "--headless",
                "--no-first-run",
                "--disable-background-networking",
                "--dump-dom",
            ])
            .arg(format!("--user-data-dir={}", tmp.path().display()))
            .arg(format!("--profile-directory={}", page.profile))
            .arg("about:blank")
            .output()
            .unwrap();
        drop(verified);
        assert!(result.status.success());
        assert!(tmp.path().join(page.profile).is_dir());
        assert!(!tmp.path().join("Default").exists());
    }
}
