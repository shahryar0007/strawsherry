// Talks to Hugging Face with the web client built into Windows, which also handles proxies and certificates.
use serde_json::{Value, json};
use std::{ffi::c_void, io, io::Read, ptr::{null, null_mut}};
use windows_sys::Win32::Networking::WinHttp::*;

struct Handle(*mut c_void);
impl Drop for Handle {
    fn drop(&mut self) { unsafe { WinHttpCloseHandle(self.0) }; }
}
impl Handle {
    fn new(h: *mut c_void) -> io::Result<Self> {
        if h.is_null() { Err(io::Error::last_os_error()) } else { Ok(Self(h)) }
    }
}

/// An answer being read. Fields close in this order: request, connection, session.
pub struct Answer { request: Handle, _connection: Handle, _session: Handle, pub status: u32 }

impl Read for Answer {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let mut n = 0u32;
        let len = buf.len().min(u32::MAX as usize) as u32;
        done(unsafe { WinHttpReadData(self.request.0, buf.as_mut_ptr().cast(), len, &mut n) })?;
        Ok(n as usize)
    }
}

fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain([0]).collect() }
fn done(ok: i32) -> io::Result<()> { if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) } }

/// Host, port and whether it is encrypted. Tests may point Strawsherry at a server on this PC, never anywhere else.
fn server(host: &str) -> (String, u16, bool) {
    if let Some(port) = std::env::var("SHERRY_TEST_HUB_PORT").ok().and_then(|p| p.parse().ok()) {
        return ("127.0.0.1".into(), port, false);
    }
    (host.into(), 443, true)
}

pub const HUGGING_FACE: &str = "huggingface.co";

pub fn testing() -> bool { std::env::var_os("SHERRY_TEST_HUB_PORT").is_some() }
pub fn offline(e: io::Error) -> String { format!("Could not reach Hugging Face. Check your internet connection. ({e})") }

impl Answer {
    pub fn json(self) -> Result<Value, String> {
        let mut text = Vec::new();
        self.take(32 << 20).read_to_end(&mut text).map_err(offline)?;
        serde_json::from_slice(&text).map_err(|_| "Hugging Face sent an answer Strawsherry can't read.".into())
    }
    /// Where a redirect leads
    fn location(&self) -> Option<String> { self.header(WINHTTP_QUERY_LOCATION) }
    fn header(&self, which: u32) -> Option<String> {
        let mut text = vec![0u16; 8192];
        let mut size = (text.len() * 2) as u32;
        if unsafe { WinHttpQueryHeaders(self.request.0, which, null(), text.as_mut_ptr().cast(), &mut size, null_mut()) } == 0 { return None; }
        String::from_utf16(&text[..size as usize / 2]).ok()
    }

    /// How long the whole file is, if the server says so
    pub fn length(&self) -> Option<u64> {
        let (mut n, mut size) = (0u32, 4u32);
        let found = unsafe { WinHttpQueryHeaders(self.request.0, WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER, null(), (&raw mut n).cast(), &mut size, null_mut()) };
        (found != 0).then_some(n.into())
    }
    pub fn text(self) -> io::Result<String> {
        let mut text = String::new();
        self.take(1 << 20).read_to_string(&mut text).map(|_| text)
    }
}

const GITHUB: &str = "github.com";
/// The newest release of a GitHub project, such as `2.6.7`. GitHub's ordinary site answers with an address that ends in it.
pub fn newest(project: &str) -> Option<String> {
    let to = request(GITHUB, &format!("/{project}/releases/latest"), (0, None), None, false).ok()?.location()?;
    let version = to.rsplit_once("/tag/")?.1.trim_start_matches('v');
    (version.starts_with(|c: char| c.is_ascii_digit()) && valid_word(version)).then(|| version.into())
}
/// A small text file of a release, and a file's size there
pub fn release_text(address: &str) -> Result<String, String> {
    let answer = release(address)?;
    answer.text().map_err(|e| format!("Could not read {address}. ({e})"))
}
pub fn release_size(address: &str) -> Result<u64, String> { release(address)?.length().ok_or_else(|| format!("GitHub gives no size for {address}.")) }
fn release(address: &str) -> Result<Answer, String> {
    let answer = get(GITHUB, address.trim_start_matches(GITHUB), 0).map_err(|e| format!("Could not reach GitHub. Check your internet connection. ({e})"))?;
    if answer.status == 200 { Ok(answer) } else { Err(format!("GitHub has no {address} (error {}).", answer.status)) }
}

/// Asks `host` for `path`, from byte `start` on. Redirects are followed, but never from https to http.
pub fn get(host: &str, path: &str, start: u64) -> io::Result<Answer> { get_range(host, path, (start, None)) }
/// The same for a piece of a file. The second number is the last byte wanted.
pub fn get_range(host: &str, path: &str, range: Range) -> io::Result<Answer> { request(host, path, range, None, true) }
type Range = (u64, Option<u64>);

/// A question to Hugging Face, as the user when there is a token
pub fn ask(path: &str, token: Option<&str>) -> io::Result<Answer> { request(HUGGING_FACE, path, (0, None), token, token.is_none()) }

/// Gets a file with the user's token. Hugging Face sends the reader on to a storage server, which must not get the token:
/// Windows would pass it on, so redirects are followed here.
pub fn get_as_user(path: &str, range: Range, token: &str) -> io::Result<Answer> {
    let mut path = path.to_string();
    for _ in 0..5 {
        let answer = request(HUGGING_FACE, &path, range, Some(token), false)?;
        if !(300..400).contains(&answer.status) { return Ok(answer); }
        let to = answer.location().ok_or(io::ErrorKind::InvalidData)?;
        if to.starts_with('/') && !to.starts_with("//") { path = to; continue; }
        let (host, rest) = to.strip_prefix("https://").and_then(|t| t.split_once('/')).ok_or(io::ErrorKind::InvalidData)?;
        return get_range(host, &format!("/{rest}"), range);
    }
    Err(io::Error::other("too many redirects"))
}

fn request(host: &str, path: &str, (start, end): Range, token: Option<&str>, follow: bool) -> io::Result<Answer> {
    let (host, port, secure) = server(host);
    unsafe {
        let session = Handle::new(WinHttpOpen(wide("model-downloader/1.0").as_ptr(), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, null(), null(), 0))?;
        done(WinHttpSetTimeouts(session.0, 10_000, 10_000, 15_000, 15_000))?;
        let connection = Handle::new(WinHttpConnect(session.0, wide(&host).as_ptr(), port, 0))?;
        let flags = if secure { WINHTTP_FLAG_SECURE } else { 0 };
        let request = Handle::new(WinHttpOpenRequest(connection.0, wide("GET").as_ptr(), wide(path).as_ptr(), null(), null(), null(), flags))?;
        if start > 0 || end.is_some() {
            let range = wide(&format!("Range: bytes={start}-{}", end.map(|e| e.to_string()).unwrap_or_default()));
            done(WinHttpAddRequestHeaders(request.0, range.as_ptr(), u32::MAX, WINHTTP_ADDREQ_FLAG_ADD))?;
        }
        if !follow {
            let never = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
            done(WinHttpSetOption(request.0, WINHTTP_OPTION_REDIRECT_POLICY, (&raw const never).cast(), 4))?;
        }
        if let Some(token) = token {
            let header = wide(&format!("Authorization: Bearer {token}"));
            done(WinHttpAddRequestHeaders(request.0, header.as_ptr(), u32::MAX, WINHTTP_ADDREQ_FLAG_ADD))?;
        }
        done(WinHttpSendRequest(request.0, null(), 0, null(), 0, 0, 0))?;
        done(WinHttpReceiveResponse(request.0, null_mut()))?;
        let (mut status, mut size) = (0u32, 4u32);
        done(WinHttpQueryHeaders(request.0, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, null(), (&raw mut status).cast(), &mut size, null_mut()))?;
        Ok(Answer { request, _connection: connection, _session: session, status })
    }
}

/// Letters that mean something in a web address are written as %XX
pub fn escape(path: &str) -> String {
    path.bytes().map(|b| match b {
        b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
        _ => format!("%{b:02X}"),
    }).collect()
}

/// `owner/model`
pub fn valid_repo(repo: &str) -> bool {
    let parts: Vec<_> = repo.split('/').collect();
    parts.len() == 2 && parts.iter().all(|p| valid_word(p))
}
/// A name that can't change the address it is put in
pub fn valid_word(s: &str) -> bool {
    !s.is_empty() && !s.starts_with('.') && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// The most downloaded GGUF versions of a full-size model. Ollama runs those on ordinary graphics cards.
pub fn gguf_versions(repo: &str) -> Result<Value, String> {
    if !valid_repo(repo) { return Err("This doesn't look like a Hugging Face model link.".into()); }
    let answer = get(HUGGING_FACE, &format!("/api/models?filter=base_model:quantized:{repo}&filter=gguf&sort=downloads&direction=-1&limit=20"), 0).map_err(offline)?;
    if answer.status != 200 { return Err(format!("Hugging Face answered with error {}. Try again later.", answer.status)); }
    let list = answer.json()?;
    Ok(list.as_array().into_iter().flatten().filter_map(|m| m["id"].as_str()).filter(|id| valid_repo(id) && id.to_ascii_lowercase().contains("gguf")).take(6).collect())
}

/// A long page of Hugging Face's list, for "Find models", and where the next one starts. The page picks what suits this PC.
pub fn list(kind: &str, search: &str, popular: bool, cursor: &str) -> Result<Value, String> {
    let which = match kind {
        // "conversational" models have a chat template, which opencode needs
        "gguf" => "filter=gguf,conversational",
        "basalt" => "filter=basalt",
        "text-to-image" | "image-to-image" | "text-to-video" | "image-to-video" => &format!("pipeline_tag={kind}"),
        _ => return Err("Strawsherry doesn't know this kind of model.".into()),
    };
    if !cursor.chars().all(|c| c.is_ascii_alphanumeric() || "%-_=.".contains(c)) { return Err("Hugging Face sent an answer Strawsherry can't read.".into()); }
    let mut path = format!("/api/models?{which}&sort={}&limit=1000", if popular { "downloads" } else { "createdAt" });
    for field in ["createdAt", "downloads", "tags", "gated"] { path += &format!("&expand[]={field}"); }
    if !search.trim().is_empty() { path += &format!("&search={}", escape(search.trim())); }
    if !cursor.is_empty() { path += &format!("&cursor={cursor}"); }
    let answer = get(HUGGING_FACE, &path, 0).map_err(offline)?;
    match answer.status {
        200 => {}
        429 => return Err(BUSY.into()),
        s => return Err(format!("Hugging Face answered with error {s}. Try again later.")),
    }
    let next = answer.header(WINHTTP_QUERY_LINK).filter(|l| l.contains("rel=\"next\""))
        .and_then(|l| Some(l.split_once("cursor=")?.1.split(['&', '>']).next()?.to_string())).unwrap_or_default();
    let list = answer.json()?;
    let models: Vec<Value> = list.as_array().into_iter().flatten().filter(|m| m["id"].as_str().is_some_and(valid_repo))
        .map(|m| json!({ "id": m["id"], "created": m["createdAt"], "downloads": m["downloads"], "tags": m["tags"] })).collect();
    Ok(json!({ "models": models, "next": next }))
}
const BUSY: &str = "Hugging Face allows only so many questions in a few minutes. Wait a little, then try again.";

/// What the page needs to know about a model: its version, labels, and the files that have a published SHA-256.
pub fn look_up(repo: &str, rev: &str) -> Result<Value, String> {
    if !valid_repo(repo) || !valid_word(rev) { return Err("This doesn't look like a Hugging Face model link.".into()); }
    let answer = get(HUGGING_FACE, &format!("/api/models/{repo}/revision/{rev}?blobs=true"), 0).map_err(offline)?;
    match answer.status {
        200 => {}
        401 | 403 | 404 => return Err("Hugging Face has no public model at this link.".into()),
        429 => return Err(BUSY.into()),
        s => return Err(format!("Hugging Face answered with error {s}. Try again later.")),
    }
    let j = answer.json()?;
    let files: Vec<Value> = j["siblings"].as_array().into_iter().flatten().filter(|f| f["lfs"]["sha256"].is_string())
        .map(|f| json!({ "path": f["rfilename"], "size": f["lfs"]["size"], "sha": f["lfs"]["sha256"] })).collect();
    Ok(json!({ "repo": j["id"], "rev": j["sha"], "gated": j["gated"] != false && !j["gated"].is_null(), "manual": j["gated"] == "manual", "tags": j["tags"], "created": j["createdAt"], "downloads": j["downloads"],
               "task": j["pipeline_tag"], "context": j["gguf"]["context_length"], "files": files }))
}
