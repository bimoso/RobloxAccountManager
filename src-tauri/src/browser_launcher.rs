//! Existing account clipboard operations. No browser or launcher access.
use crate::{accounts, crypto_context, encryption, logging, models::Account, settings};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::Path;
use tauri::AppHandle;

// Used only to redact legacy secrets in clipboard logs.
pub fn get_donut_token(dir: &Path) -> Option<String> {
    let settings = settings::load_from_dir(dir).unwrap_or_else(|_| settings::default_settings());
    let enc = settings.donut_api_token_enc.as_deref()?;
    if enc.is_empty() {
        return None;
    }

    let ctx = crypto_context::resolve(dir);
    match encryption::decrypt_field(
        enc,
        ctx.passphrase_mode,
        ctx.safe_storage_ready,
        ctx.device_key,
    ) {
        Ok(Some(token)) if !token.is_empty() => Some(token),
        _ => None,
    }
}

/// Load the Account_Store for the app-data `dir`, resolving crypto inputs via
/// [`crypto_context`] exactly as the command layer does. Returns the account
/// list (ciphertext-preserving for any entry whose cookie failed to decrypt); a
/// store read failure remains an error, distinct from an unknown account.
pub(crate) fn load_accounts(dir: &Path) -> Result<Vec<Account>, accounts::LoadError> {
    let ctx = crypto_context::resolve(dir);
    accounts::load_from_dir(
        dir,
        ctx.passphrase_mode,
        ctx.safe_storage_ready,
        ctx.device_key,
    )
    .map(|load| load.accounts)
}

// ── Copy Cookie (account-browser-launcher Req 5.2-5.5) ────────────────────────

/// Abstraction over the system clipboard for the Copy Cookie flow, so the
/// write-then-read-back verification logic is testable without a real clipboard
/// and decoupled from the Tauri command layer.
///
/// The legacy JS build used legacy JS runtime's main-process `clipboard` module directly;
/// the Tauri_Build's `browser_copy_cookie` command (Task 13.7) supplies a
/// concrete implementation backed by `tauri-plugin-clipboard-manager`
/// (`app.clipboard().write_text(...)` / `.read_text()`), while unit tests supply
/// a fake. Both methods return `Err` on an OS clipboard failure so the flow can
/// surface the distinct error messages Requirement 5.5 requires.
pub trait Clipboard {
    /// Write plain text to the system clipboard (`clipboard.writeText`).
    fn write_text(&self, text: &str) -> Result<(), String>;
    /// Read the current plain-text clipboard contents (`clipboard.readText`).
    fn read_text(&self) -> Result<String, String>;
}

/// The result of [`copy_account_cookie_with`] — the Rust form of
/// `copyAccountCookie`'s `{ ok, error? }` resolve value, serialized to the exact
/// shape the Renderer_UI already branches on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CopyCookieResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl CopyCookieResult {
    fn ok() -> Self {
        CopyCookieResult {
            ok: true,
            error: None,
        }
    }

    fn err(message: impl Into<String>) -> Self {
        CopyCookieResult {
            ok: false,
            error: Some(message.into()),
        }
    }
}

/// A human-facing label for an account, used only in user-facing error text — the
/// port of the legacy JS backend's `accountLabel(account)`. Prefers the nickname, then the
/// username, then the user id, then the internal id, so the message always names
/// *some* account even for a barely-populated record. (The Rust `Account` fields
/// are non-`Option` strings, so "present" means non-empty, matching the JS `||`.)
pub fn account_label(account: &Account) -> String {
    for candidate in [
        &account.nickname,
        &account.username,
        &account.user_id,
        &account.id,
    ] {
        if !candidate.is_empty() {
            return candidate.clone();
        }
    }
    "this account".to_string()
}

/// Copy an account's `.ROBLOSECURITY` cookie to the system clipboard with
/// post-write read-back verification — the port of the legacy JS backend's
/// `copyAccountCookie(accountId)` (account-browser-launcher Req 5.2-5.5).
///
/// ```js
/// async function copyAccountCookie(accountId) {
///   const account = loadAccounts().find(a => a.id === accountId) || null;
///   if (!account) return { ok:false, error:'Account not found.' };
///   const cookie = account.cookie;
///   if (!cookie) return { ok:false, error:`No cookie is stored for ${accountLabel(account)}.` };
///   try { clipboard.writeText(cookie); } catch { return { ok:false, error:'Could not write the cookie to the clipboard.' }; }
///   let readBack; try { readBack = clipboard.readText(); } catch { return { ok:false, error:'Could not verify the cookie on the clipboard.' }; }
///   if (readBack !== cookie) return { ok:false, error:'The cookie could not be verified on the clipboard.' };
///   return { ok:true };
/// }
/// ```
///
/// The flow, matching the legacy JS build step for step:
///   1. Unknown account → `Account not found.`; an unreadable store reports its
///      read/corruption error. Both leave the clipboard untouched.
///   2. No stored cookie → an account-identifying error, clipboard untouched
///      (Req 5.4 / Property 15).
///   3. Write the decrypted cookie; a write failure → error, cookie stored value
///      unchanged (Req 5.5).
///   4. Read the clipboard back; a read failure → error (Req 5.5).
///   5. Require the read-back to EXACTLY equal the written cookie; a mismatch →
///      error (Req 5.3/5.5). Only an exact match yields success.
///
/// The account's stored cookie is never modified by this flow. `account.cookie`
/// is already decrypted by [`load_accounts`]. Logging (with the cookie supplied
/// purely as a redaction secret, Req 6) is applied by the Task 13.7 command
/// wrapper, mirroring how the login/inject flows defer logging to their commands.
pub fn copy_account_cookie_with(
    dir: &Path,
    account_id: &str,
    clipboard: &dyn Clipboard,
) -> CopyCookieResult {
    let accounts = match load_accounts(dir) {
        Ok(accounts) => accounts,
        Err(error) => return CopyCookieResult::err(error.to_string()),
    };
    let account = match accounts.into_iter().find(|a| a.id == account_id) {
        Some(account) => account,
        None => return CopyCookieResult::err("Account not found."),
    };

    // No cookie stored: error naming the account, DO NOT touch the clipboard
    // (Req 5.4 / Property 15).
    let cookie = account.cookie.clone();
    if cookie.is_empty() {
        return CopyCookieResult::err(format!(
            "No cookie is stored for {}.",
            account_label(&account)
        ));
    }

    // Write, then read back and require an exact match (Req 5.2/5.3/5.5).
    if clipboard.write_text(&cookie).is_err() {
        return CopyCookieResult::err("Could not write the cookie to the clipboard.");
    }
    let read_back = match clipboard.read_text() {
        Ok(text) => text,
        Err(_) => return CopyCookieResult::err("Could not verify the cookie on the clipboard."),
    };
    if read_back != cookie {
        return CopyCookieResult::err("The cookie could not be verified on the clipboard.");
    }

    CopyCookieResult::ok()
}

/// The result of [`copy_cookies_bulk_with`] — the bulk sibling of
/// [`CopyCookieResult`]. `failed_ids` names every requested id whose cookie
/// could not be included (unknown id, empty cookie, or a failed clipboard
/// round-trip) so the Renderer_UI can report exactly which accounts to retry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CopyCookiesBulkResult {
    pub total: usize,
    pub copied: usize,
    pub failed_ids: Vec<String>,
}

/// Bulk Copy-Cookie: join every selected account's decrypted `.ROBLOSECURITY`
/// cookie into ONE newline-separated clipboard write (with the same read-back
/// verification as [`copy_account_cookie_with`]) instead of clobbering the
/// clipboard N times.
///
/// Per-account lookup/decryption failures (unknown id, empty cookie) land in
/// `failed_ids` without aborting the batch. A failed write or read-back marks
/// every cookie-bearing id failed too — the clipboard content is then not the
/// batch, so nothing may be reported as copied.
pub fn copy_cookies_bulk_with(
    dir: &Path,
    account_ids: &[String],
    clipboard: &dyn Clipboard,
) -> CopyCookiesBulkResult {
    let total = account_ids.len();
    let accounts = load_accounts(dir).unwrap_or_default();

    let mut plaintexts: Vec<String> = Vec::new();
    let mut matched_ids: Vec<String> = Vec::new();
    let mut failed_ids: Vec<String> = Vec::new();
    for id in account_ids {
        match accounts.iter().find(|a| &a.id == id) {
            Some(account) if !account.cookie.is_empty() => {
                plaintexts.push(account.cookie.clone());
                matched_ids.push(id.clone());
            }
            _ => failed_ids.push(id.clone()),
        }
    }

    let copied = if plaintexts.is_empty() {
        0
    } else {
        let joined = plaintexts.join("\n");
        let verified = clipboard.write_text(&joined).is_ok()
            && clipboard.read_text().ok().as_deref() == Some(joined.as_str());
        if verified {
            plaintexts.len()
        } else {
            // The batch never made it onto the clipboard intact: report every
            // cookie-bearing id as failed alongside the per-id failures.
            failed_ids.extend(matched_ids);
            0
        }
    };

    CopyCookiesBulkResult {
        total,
        copied,
        failed_ids,
    }
}

/// The concrete [`Clipboard`] backed by `tauri-plugin-clipboard-manager`, the
/// Tauri_Build's replacement for legacy JS runtime's main-process `clipboard` module
/// (design "Overview" rationale). Wraps an [`AppHandle`] and delegates to the
/// plugin's `ClipboardExt::clipboard().write_text()` / `.read_text()`; any OS
/// clipboard failure surfaces as `Err(String)` so [`copy_account_cookie_with`]
/// can report the distinct write/verify error messages Requirement 5.5 requires.
pub struct TauriClipboard<'a> {
    app: &'a AppHandle,
}

impl<'a> TauriClipboard<'a> {
    /// Wrap an [`AppHandle`] for the duration of one Copy Cookie invocation.
    pub fn new(app: &'a AppHandle) -> Self {
        TauriClipboard { app }
    }
}

impl Clipboard for TauriClipboard<'_> {
    fn write_text(&self, text: &str) -> Result<(), String> {
        use tauri_plugin_clipboard_manager::ClipboardExt;
        self.app
            .clipboard()
            .write_text(text.to_string())
            .map_err(|e| e.to_string())
    }

    fn read_text(&self) -> Result<String, String> {
        use tauri_plugin_clipboard_manager::ClipboardExt;
        self.app.clipboard().read_text().map_err(|e| e.to_string())
    }
}

/// `browser:copyCookie` — copy an account's `.ROBLOSECURITY` cookie to the system
/// clipboard with read-back verification. Ports
/// `legacy command handler('browser:copyCookie', (_, accountId) =>
/// copyAccountCookie(accountId))` (Requirement 10.1); the parameter order matches
/// the legacy handler (a single `accountId`).
///
/// Uses the real [`TauriClipboard`] (`tauri-plugin-clipboard-manager`) and the
/// pure [`copy_account_cookie_with`] flow. Logs the outcome via
/// [`logging::log_browser`] with the cookie supplied purely as a redaction secret
/// (Requirement 4.3), mirroring the legacy JS backend's `copyAccountCookie` log points, then
/// returns the `{ ok, error? }` result the Renderer_UI already branches on.
#[tauri::command]
pub async fn browser_copy_cookie(
    app: AppHandle,
    account_id: String,
) -> Result<CopyCookieResult, String> {
    // The only internal-error path this command has is failing to resolve the
    // app-data directory; route it through the centralized logger (Requirement
    // 7.1). Every other outcome resolves to `Ok(CopyCookieResult { .. })`.
    let dir = match accounts::store_dir(&app) {
        Ok(dir) => dir,
        Err(e) => return crate::logging::log_command_result("browser_copy_cookie", Err(e)),
    };
    let donut_token = get_donut_token(&dir);

    // The cookie is looked up again here only to feed `log_browser`'s redaction
    // set and to name the account in the success/failure log lines, mirroring how
    // the legacy JS backend's `copyAccountCookie` logs with the account + cookie in scope. The
    // authoritative copy decision is made entirely by `copy_account_cookie_with`.
    let account = load_accounts(&dir)
        .unwrap_or_default()
        .into_iter()
        .find(|a| a.id == account_id);
    let cookie_secret = account.as_ref().map(|a| a.cookie.clone());

    let clipboard = TauriClipboard::new(&app);
    let result = copy_account_cookie_with(&dir, &account_id, &clipboard);

    // Log points ported 1:1 from `copyAccountCookie` (success + each failure),
    // always redaction-safe (the cookie is passed only as a secret).
    if result.ok {
        logging::log_browser(
            &app,
            "info",
            "Copied the account cookie to the clipboard.",
            Value::Null,
            account.as_ref(),
            cookie_secret.as_deref(),
            donut_token.as_deref(),
        );
    } else {
        let (message, meta): (&str, Value) = match result.error.as_deref() {
            Some("Account not found.") => (
                "Copy Cookie: account not found.",
                json!({ "accountId": account_id }),
            ),
            Some("Could not write the cookie to the clipboard.") => (
                "Copy Cookie: failed to write the cookie to the clipboard.",
                Value::Null,
            ),
            Some("Could not verify the cookie on the clipboard.") => (
                "Copy Cookie: failed to read the clipboard back.",
                Value::Null,
            ),
            Some("The cookie could not be verified on the clipboard.") => (
                "Copy Cookie: clipboard read-back did not match the copied cookie.",
                Value::Null,
            ),
            // No-cookie-stored case (and any other): account-scoped error line.
            _ => (
                "Copy Cookie: no ROBLOSECURITY cookie stored for this account.",
                Value::Null,
            ),
        };
        // The "account not found" line carries no account (there is none); every
        // other line stamps the account, matching the legacy JS backend's log calls.
        let account_for_log = if meta.is_null() {
            account.as_ref()
        } else {
            None
        };
        logging::log_browser(
            &app,
            "error",
            message,
            meta,
            account_for_log,
            cookie_secret.as_deref(),
            donut_token.as_deref(),
        );
    }

    Ok(result)
}

/// `browser:copyCookiesBulk` — copy many accounts' cookies to the system
/// clipboard in one newline-separated write with read-back verification.
/// Companion to [`browser_copy_cookie`] for the Accounts bulk bar; per-account
/// failures are reported through [`CopyCookiesBulkResult::failed_ids`] without
/// aborting the batch.
#[tauri::command]
pub async fn browser_copy_cookies_bulk(
    app: AppHandle,
    account_ids: Vec<String>,
) -> Result<CopyCookiesBulkResult, String> {
    let dir = match accounts::store_dir(&app) {
        Ok(dir) => dir,
        Err(e) => return crate::logging::log_command_result("browser_copy_cookies_bulk", Err(e)),
    };
    let donut_token = get_donut_token(&dir);

    let clipboard = TauriClipboard::new(&app);
    let result = copy_cookies_bulk_with(&dir, &account_ids, &clipboard);

    // One redaction-safe summary line for the whole batch (no secrets in meta).
    logging::log_browser(
        &app,
        if result.copied == result.total {
            "info"
        } else {
            "warn"
        },
        "Bulk Copy Cookie finished.",
        json!({
            "total": result.total,
            "copied": result.copied,
            "failedIds": result.failed_ids,
        }),
        None,
        None,
        donut_token.as_deref(),
    );

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Map;
    use std::sync::Mutex as StdMutex;

    fn unique_temp_dir(tag: &str) -> std::path::PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("mr_browser_test_{tag}_{}_{n}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    /// Write a minimal Account_Store with a single plaintext (no-tag) cookie that
    /// `decrypt_field` passes through unchanged, so `load_accounts` returns it
    /// decrypted to itself.
    fn write_account(dir: &Path, id: &str, cookie: &str) {
        let store = json!([{
            "id": id,
            "username": "user",
            "userId": "42",
            "nickname": "Nick",
            "cookie": cookie,
            "createdAt": "2024-01-01T00:00:00.000Z"
        }]);
        std::fs::write(
            accounts::accounts_path_in(dir),
            serde_json::to_vec(&store).unwrap(),
        )
        .expect("seed accounts.json");
    }

    /// A fake clipboard with injectable write/read failures and an optional
    /// read-back override, for the Copy Cookie verification tests.
    struct FakeClipboard {
        content: StdMutex<Option<String>>,
        fail_write: bool,
        fail_read: bool,
        read_override: Option<String>,
    }

    impl FakeClipboard {
        /// A working clipboard, initially empty (never written).
        fn working() -> Self {
            FakeClipboard {
                content: StdMutex::new(None),
                fail_write: false,
                fail_read: false,
                read_override: None,
            }
        }

        /// Whether `write_text` was ever called (to assert the clipboard was left
        /// untouched on the no-cookie / not-found paths).
        fn was_written(&self) -> bool {
            self.content.lock().unwrap().is_some()
        }
    }

    impl Clipboard for FakeClipboard {
        fn write_text(&self, text: &str) -> Result<(), String> {
            if self.fail_write {
                return Err("write failed".to_string());
            }
            *self.content.lock().unwrap() = Some(text.to_string());
            Ok(())
        }

        fn read_text(&self) -> Result<String, String> {
            if self.fail_read {
                return Err("read failed".to_string());
            }
            if let Some(o) = &self.read_override {
                return Ok(o.clone());
            }
            Ok(self.content.lock().unwrap().clone().unwrap_or_default())
        }
    }

    // ── account_label ────────────────────────────────────────────────────────

    #[test]
    fn account_label_prefers_nickname_then_username_then_ids() {
        let mut acc = Account {
            id: "id-1".to_string(),
            username: "user-1".to_string(),
            user_id: "42".to_string(),
            nickname: "Nick".to_string(),
            cookie: String::new(),
            password: String::new(),
            password_is_plaintext: false,
            login_username: None,
            created_at: String::new(),
            last_used: None,
            donut_profile_id: None,
            donut_profile_pending_delete: false,
            extra: Map::new(),
        };
        assert_eq!(account_label(&acc), "Nick");
        acc.nickname = String::new();
        assert_eq!(account_label(&acc), "user-1");
        acc.username = String::new();
        assert_eq!(account_label(&acc), "42");
        acc.user_id = String::new();
        assert_eq!(account_label(&acc), "id-1");
        acc.id = String::new();
        assert_eq!(account_label(&acc), "this account");
    }

    #[test]
    fn copy_cookie_succeeds_when_readback_matches() {
        let dir = unique_temp_dir("copy_ok");
        write_account(&dir, "acc-1", "plain-cookie-value-123");

        let clip = FakeClipboard::working();
        let result = copy_account_cookie_with(&dir, "acc-1", &clip);

        assert_eq!(
            result,
            CopyCookieResult {
                ok: true,
                error: None
            }
        );
        // The exact cookie was placed on the clipboard.
        assert_eq!(
            clip.content.lock().unwrap().as_deref(),
            Some("plain-cookie-value-123")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_cookie_account_not_found_leaves_clipboard_untouched() {
        // No accounts.json at all -> load yields an empty store -> not found.
        let dir = unique_temp_dir("copy_notfound");
        let clip = FakeClipboard::working();

        let result = copy_account_cookie_with(&dir, "acc-1", &clip);
        assert_eq!(result.ok, false);
        assert_eq!(result.error.as_deref(), Some("Account not found."));
        assert!(!clip.was_written(), "clipboard must not be touched");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_cookie_reports_corruption_instead_of_missing_account() {
        let dir = unique_temp_dir("copy_corrupt");
        write_account(&dir, "acc-1", "plain-cookie-value-123");
        let path = accounts::accounts_path_in(&dir);
        let mut bytes = std::fs::read(&path).unwrap();
        bytes.extend_from_slice(b"null,\n    \"gameTarget\": \"123\"\n  }\n]");
        std::fs::write(&path, &bytes).unwrap();
        let clip = FakeClipboard::working();
        let result = copy_account_cookie_with(&dir, "acc-1", &clip);
        assert!(!result.ok);
        assert!(result.error.unwrap().contains("file corruption"));
        assert!(!clip.was_written());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_cookie_no_stored_cookie_leaves_clipboard_untouched() {
        let dir = unique_temp_dir("copy_nocookie");
        write_account(&dir, "acc-1", "");
        let clip = FakeClipboard::working();

        let result = copy_account_cookie_with(&dir, "acc-1", &clip);
        assert_eq!(result.ok, false);
        // The message names the account (nickname "Nick" from write_account).
        assert_eq!(
            result.error.as_deref(),
            Some("No cookie is stored for Nick.")
        );
        assert!(
            !clip.was_written(),
            "clipboard must not be touched (Req 5.4)"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_cookie_write_failure_is_reported() {
        let dir = unique_temp_dir("copy_writefail");
        write_account(&dir, "acc-1", "plain-cookie-value-123");

        let mut clip = FakeClipboard::working();
        clip.fail_write = true;

        let result = copy_account_cookie_with(&dir, "acc-1", &clip);
        assert_eq!(result.ok, false);
        assert_eq!(
            result.error.as_deref(),
            Some("Could not write the cookie to the clipboard.")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_cookie_read_failure_is_reported() {
        let dir = unique_temp_dir("copy_readfail");
        write_account(&dir, "acc-1", "plain-cookie-value-123");

        let mut clip = FakeClipboard::working();
        clip.fail_read = true;

        let result = copy_account_cookie_with(&dir, "acc-1", &clip);
        assert_eq!(result.ok, false);
        assert_eq!(
            result.error.as_deref(),
            Some("Could not verify the cookie on the clipboard.")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn copy_cookie_readback_mismatch_is_reported() {
        let dir = unique_temp_dir("copy_mismatch");
        write_account(&dir, "acc-1", "plain-cookie-value-123");

        let mut clip = FakeClipboard::working();
        // Read-back returns a different value than what was written (e.g. another
        // app clobbered the clipboard) -> verification must fail (Req 5.3/5.5).
        clip.read_override = Some("something-else".to_string());

        let result = copy_account_cookie_with(&dir, "acc-1", &clip);
        assert_eq!(result.ok, false);
        assert_eq!(
            result.error.as_deref(),
            Some("The cookie could not be verified on the clipboard.")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
