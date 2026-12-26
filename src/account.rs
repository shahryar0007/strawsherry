// The user's Hugging Face token, for models whose author asks people to accept terms first.
// Windows Credential Manager keeps it, encrypted for this Windows user. It is never written to a file or shown in the page.
use crate::{hub, tools};
use serde_json::{Value, json};
use std::{io, ptr::{null, null_mut}};
use windows_sys::Win32::{Foundation::ERROR_NOT_FOUND, Security::Credentials::*, UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}};

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }
/// Tests have an entry of their own, so they never read or change the user's token
fn entry() -> Vec<u16> { wide(if hub::testing() { "Sherry test: huggingface.co" } else { "Sherry: huggingface.co" }) }

pub fn token() -> Option<String> {
    let mut found: *mut CREDENTIALW = null_mut();
    unsafe {
        if CredReadW(entry().as_ptr(), CRED_TYPE_GENERIC, 0, &mut found) == 0 { return None; }
        let c = &*found;
        let text = if c.CredentialBlobSize == 0 { None } else { String::from_utf8(std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec()).ok() };
        CredFree(found.cast());
        text.filter(|t| valid(t))
    }
}

/// It goes into a header, so nothing but letters and digits may be in it
fn valid(token: &str) -> bool {
    token.len() < 300 && token.strip_prefix("hf_").is_some_and(|t| !t.is_empty() && t.bytes().all(|b| b.is_ascii_alphanumeric()))
}

fn save(token: &str) -> io::Result<()> {
    let (mut target, mut user, mut bytes) = (entry(), wide("Hugging Face token"), token.as_bytes().to_vec());
    let c = CREDENTIALW {
        Type: CRED_TYPE_GENERIC, TargetName: target.as_mut_ptr(), UserName: user.as_mut_ptr(), CredentialBlobSize: bytes.len() as u32,
        CredentialBlob: bytes.as_mut_ptr(), Persist: CRED_PERSIST_LOCAL_MACHINE, ..unsafe { std::mem::zeroed() }
    };
    if unsafe { CredWriteW(&c, 0) } == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

/// Asks Hugging Face whose token this is, and keeps it only if it works and can't change the account
pub fn connect(token: &str) -> Result<String, String> {
    let token = token.trim();
    if !valid(token) { return Err("A Hugging Face token starts with hf_ and has only letters and digits. Copy the whole token.".into()); }
    let answer = hub::ask("/api/whoami-v2", Some(token)).map_err(hub::offline)?;
    match answer.status {
        200 => {}
        401 | 403 => return Err("Hugging Face doesn't accept this token. Copy it again, or create a new one.".into()),
        s => return Err(format!("Hugging Face answered with error {s}. Try again later.")),
    }
    let who = answer.json()?;
    if who["auth"]["accessToken"]["role"] == "write" {
        return Err("This token can also change your Hugging Face account. Create one that can only read, with the Create token button.".into());
    }
    save(token).map_err(|e| format!("Windows could not store the token: {e}"))?;
    Ok(who["name"].as_str().unwrap_or("your account").into())
}

pub fn disconnect() -> Result<(), String> {
    if unsafe { CredDeleteW(entry().as_ptr(), CRED_TYPE_GENERIC, 0) } != 0 { return Ok(()); }
    let e = io::Error::last_os_error();
    if e.raw_os_error() == Some(ERROR_NOT_FOUND as i32) { Ok(()) } else { Err(format!("Windows could not remove the token: {e}")) }
}

/// Whether this PC may download a model with terms: `open`, `connect` (no token yet), `token` (it no longer works),
/// `waiting` (the author has not answered) or `terms` (not accepted yet, or the token may not read such models).
pub fn access(repo: &str) -> Result<Value, String> {
    if !hub::valid_repo(repo) { return Err("This doesn't look like a Hugging Face model link.".into()); }
    let Some(token) = token() else { return Ok(json!("connect")) };
    let answer = hub::ask(&format!("/api/models/{repo}/auth-check"), Some(&token)).map_err(hub::offline)?;
    let status = answer.status;
    Ok(json!(match status {
        200..=299 => "open",
        // Hugging Face answers 401 with the same text for a wrong token and for none
        401 => "token",
        403 if answer.json().is_ok_and(|j| j["error"].as_str().is_some_and(|e| e.contains("awaiting"))) => "waiting",
        403 => "terms",
        s => return Err(format!("Hugging Face answered with error {s}. Try again later.")),
    }))
}

/// Opens a page in the user's browser. Strawsherry's own page can only name a model or one of the pages below, never another address.
pub fn open_page(repo: &str) -> Result<(), String> {
    let address = if repo.is_empty() {
        "https://huggingface.co/settings/tokens/new?tokenType=fineGrained&displayName=model-downloads&canReadGatedRepos=true".into()
    } else if repo == "nvidia" { "https://www.nvidia.com/drivers/".into()
    } else if repo == "amd" { "https://www.amd.com/en/support/download/drivers.html".into()
    } else if repo == "intel" { "https://www.intel.com/content/www/us/en/download-center/home.html".into()
    } else if repo == "webview2" { "https://developer.microsoft.com/microsoft-edge/webview2/".into()
    } else if repo == "sherry" && !tools::REPO.is_empty() { format!("https://github.com/{}/releases/latest", tools::REPO)
    } else if hub::valid_repo(repo) { format!("https://huggingface.co/{repo}") } else { return Err("This doesn't look like a Hugging Face model link.".into()) };
    let result = unsafe { ShellExecuteW(null_mut(), wide("open").as_ptr(), wide(&address).as_ptr(), null(), null(), SW_SHOWNORMAL) };
    if result as usize > 32 { Ok(()) } else { Err(format!("Could not open your browser. Go to {address}")) }
}
