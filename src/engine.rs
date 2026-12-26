// Loads and unloads language models. BASALT runs only while Strawsherry needs it; Ollama is shared with other programs on this PC.
// Everything here talks to this PC only (127.0.0.1).
use crate::{settings, tools};
use serde_json::{Value, json};
use std::{
    fs, io, io::{Read, Write}, net::{SocketAddr, TcpStream}, os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::atomic::{AtomicBool, Ordering::Relaxed}, thread::sleep, time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    System::{
        JobObjects::{AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JobObjectExtendedLimitInformation, SetInformationJobObject},
        Threading::CREATE_NO_WINDOW,
    },
};

pub const OLLAMA: u16 = 11434;
/// Set by Ctrl+C while a model loads
pub static STOP: AtomicBool = AtomicBool::new(false);

type Result<T> = std::result::Result<T, String>;

/// Programs in this group end when Strawsherry ends, however that happens, so no model stays on the graphics card.
struct Group(HANDLE);
impl Group {
    fn new() -> io::Result<Self> {
        unsafe {
            let group = Group(CreateJobObjectW(std::ptr::null(), std::ptr::null()));
            if group.0.is_null() { return Err(io::Error::last_os_error()); }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let size = std::mem::size_of_val(&limits) as u32;
            if SetInformationJobObject(group.0, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size) == 0 { return Err(io::Error::last_os_error()); }
            Ok(group)
        }
    }
    fn add(&self, child: &Child) -> io::Result<()> {
        if unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle() as HANDLE) } == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
    }
}
impl Drop for Group { fn drop(&mut self) { unsafe { CloseHandle(self.0); } } }

/// A server without its own window, so Ctrl+C in the terminal doesn't reach it. What it prints goes to `log`.
fn server(command: &mut Command, log: &Path) -> Result<(Group, Child)> {
    let mut start = || -> io::Result<(Group, Child)> {
        fs::create_dir_all(log.parent().ok_or(io::ErrorKind::NotFound)?)?;
        let out = fs::File::create(log)?;
        let group = Group::new()?;
        let mut child = command.creation_flags(CREATE_NO_WINDOW).stdin(Stdio::null()).stderr(out.try_clone()?).stdout(out).spawn()?;
        if let Err(e) = group.add(&child) { let _ = child.kill(); return Err(e); }
        Ok((group, child))
    };
    start().map_err(|e| format!("Could not start {}: {e}", command.get_program().to_string_lossy()))
}

/// One request to a server on this PC. HTTP/1.0, so the answer simply ends when the connection closes.
fn send(port: u16, method: &str, path: &str, size: u64, body: &mut dyn Read, wait: Duration) -> Result<(u16, Value)> {
    let mut talk = || -> io::Result<(u16, Value)> {
        let mut s = TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_secs(2))?;
        s.set_read_timeout(Some(wait))?;
        s.set_write_timeout(Some(wait))?;
        write!(s, "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {size}\r\n\r\n")?;
        let mut buffer = vec![0u8; if size > 65536 { 4 << 20 } else { 65536 }];
        loop {
            // Only copying a model can be stopped. After Ctrl+C in opencode, unloading must still work.
            if size > 65536 && STOP.load(Relaxed) { return Err(io::ErrorKind::Interrupted.into()); }
            let n = body.read(&mut buffer)?;
            if n == 0 { break; }
            s.write_all(&buffer[..n])?;
        }
        let mut answer = Vec::new();
        s.read_to_end(&mut answer)?;
        let split = answer.windows(4).position(|w| w == b"\r\n\r\n").ok_or(io::ErrorKind::InvalidData)?;
        let status = String::from_utf8_lossy(&answer[..split]).split(' ').nth(1).and_then(|c| c.parse().ok()).ok_or(io::ErrorKind::InvalidData)?;
        Ok((status, serde_json::from_slice(&answer[split + 4..]).unwrap_or_default()))
    };
    talk().map_err(|e| e.to_string())
}
fn get(port: u16, path: &str) -> Result<(u16, Value)> { send(port, "GET", path, 0, &mut io::empty(), Duration::from_secs(5)) }

/// A question to Ollama. Its own error text is passed on.
fn ollama(method: &str, path: &str, body: Value, minutes: u64) -> Result<Value> {
    let text = body.to_string();
    let (status, answer) = send(OLLAMA, method, path, text.len() as u64, &mut text.as_bytes(), Duration::from_secs(minutes * 60))
        .map_err(|e| format!("Ollama did not answer: {e}"))?;
    if status < 300 { return Ok(answer); }
    Err(format!("Ollama: {}", answer["error"].as_str().map_or_else(|| format!("error {status}"), str::to_string)))
}

/// Takes whatever Ollama has loaded off the graphics card. It loads again when someone uses it.
pub fn empty_ollama() {
    let Ok((200, loaded)) = get(OLLAMA, "/api/ps") else { return };
    for name in loaded["models"].as_array().into_iter().flatten().filter_map(|m| m["name"].as_str()) {
        println!("Unloading {name} from Ollama.");
        if let Err(e) = unload(name) { eprintln!("{e}"); }
    }
}
fn unload(name: &str) -> Result<()> {
    ollama("POST", "/api/generate", json!({ "model": name, "keep_alive": 0 }), 1)?;
    // The answer comes before the memory is free
    for _ in 0..50 {
        let (_, loaded) = get(OLLAMA, "/api/ps")?;
        if !loaded["models"].as_array().into_iter().flatten().any(|m| m["name"] == name) { return Ok(()); }
        sleep(Duration::from_millis(200));
    }
    Err(format!("Ollama has not unloaded {name} yet."))
}

/// Ollama's copy of a model is named after its content, so renaming or moving the model doesn't make a second copy
fn copy_name(sha: &str) -> String { format!("sherry:{}", sha.get(..12).unwrap_or(sha)) }

/// Removes Ollama's copy when the user deletes a model. No copy, or no Ollama, is fine.
pub fn forget(sha: &str) {
    if get(OLLAMA, "/api/version").is_ok() { let _ = ollama("DELETE", "/api/delete", json!({ "model": copy_name(sha) }), 1); }
}

/// A loaded model. Dropping it unloads the model.
pub struct Loaded { pub url: String, pub id: String, pub tools: bool, copy: Option<String>, _server: Option<(Group, Child)> }
impl Drop for Loaded {
    fn drop(&mut self) {
        if let Some(name) = &self.copy && let Err(e) = unload(name) { eprintln!("{e}"); }
        if let Some((_, child)) = &mut self._server {
            // Closing the group ends it and everything it started; the server itself goes first
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// The model's files, after checking that all of them are here
pub fn files(model: &Value) -> Result<Vec<(PathBuf, String, String)>> {
    let name = model["name"].as_str().unwrap_or_default();
    let missing = || format!("{name} is not downloaded yet. Type `sherry` to open the window and download it.");
    let at = model["at"].as_str().filter(|a| !a.is_empty()).ok_or_else(missing)?;
    let parts = model["parts"].as_array().filter(|p| !p.is_empty()).ok_or_else(missing)?;
    parts.iter().map(|p| {
        let text = |key: &str| p[key].as_str().unwrap_or_default();
        let file = Path::new(at).join(text("to"));
        if fs::metadata(&file).ok().map(|m| m.len()) != p["size"].as_u64() { return Err(missing()); }
        // Split models need their published names, which files the user already had may not carry
        Ok((file, text("path").rsplit('/').next().unwrap_or_default().to_string(), text("sha").to_ascii_lowercase()))
    }).collect()
}

fn stopped() -> Result<()> { if STOP.load(Relaxed) { Err("Stopped. Nothing stays loaded.".into()) } else { Ok(()) } }
fn progress(text: &str) { print!("\r{text:<60}"); let _ = io::stdout().flush(); }

pub fn load(model: &Value, ram_limit: f64) -> Result<Loaded> {
    let files = files(model)?;
    let context = model["ctx"].as_u64().unwrap_or(64) * 1024;
    let result = if model["engine"] == "BASALT" { basalt(model, &files[0].0, context) } else { gguf(&files, context, ram_limit) };
    println!();
    result
}

fn basalt(model: &Value, file: &Path, context: u64) -> Result<Loaded> {
    let folder = tools::basalt().ok().filter(|_| tools::basalt_version().is_some()).ok_or("BASALT is not installed. Open Strawsherry and install it under Settings.")?;
    let name = model["name"].as_str().unwrap_or_default();
    let port = tools::free_port()?;
    let log = settings::data_folder().map_err(|e| e.to_string())?.join("logs").join("basalt.log");
    let mut command = Command::new(folder.join(r"bin\basalt.exe"));
    command.arg("serve");
    // Tests use BASALT's own stand-in engine, which needs no model
    if std::env::var_os("SHERRY_TEST_MOCK").is_some() { command.arg("--mock-engine"); }
    else {
        command.arg(file).args(["--max-context", &context.to_string(), "--conversation-cache-disk-mib", "0"]);
        // Flags that fit one model only, such as the KV type, belong to the agreed file. Other models use BASALT's own choice.
        let agreed = settings::starting_models().map_err(|e| e.to_string())?;
        let sha = &model["parts"][0]["sha"];
        let known = agreed.as_array().into_iter().flatten().find(|m| m["parts"][0]["sha"] == *sha);
        command.args(known.and_then(|m| m["flags"].as_array()).into_iter().flatten().filter_map(Value::as_str));
    }
    command.args(["--alias", name, "--host", "127.0.0.1", "--port", &port.to_string()]).current_dir(&folder);
    let mut server = server(&mut command, &log)?;
    let problem = |what: &str| {
        let text = fs::read(&log).map(|t| String::from_utf8_lossy(&t).into_owned()).unwrap_or_default();
        let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
        format!("{what}\n{}\nFull log: {}", lines[lines.len().saturating_sub(8)..].join("\n"), log.display())
    };
    let mut idle = Instant::now();
    loop {
        stopped()?;
        if let Ok(Some(_)) = server.1.try_wait() { return Err(problem("BASALT stopped while loading.")); }
        if let Ok((_, h)) = get(port, "/health") && h["service"] == "basalt" {
            if h["loaded"] == true { break; }
            if h["loading"] == true { idle = Instant::now(); }
            if let Some(p) = h["percent"].as_f64() { progress(&format!("Loading {p:.0}%")); }
        }
        if idle.elapsed() > Duration::from_secs(60) { return Err(problem("BASALT is not loading the model.")); }
        sleep(Duration::from_millis(300));
    }
    progress("Loaded.");
    Ok(Loaded { url: format!("http://127.0.0.1:{port}/v1"), id: name.into(), tools: true, copy: None, _server: Some(server) })
}

fn gguf(files: &[(PathBuf, String, String)], context: u64, ram_limit: f64) -> Result<Loaded> {
    let mut own = None;
    if get(OLLAMA, "/api/version").is_err() {
        let program = tools::ollama().ok_or("Ollama is not installed. Open Strawsherry and install it under Settings.")?;
        let log = settings::data_folder().map_err(|e| e.to_string())?.join("logs").join("ollama.log");
        own = Some(server(Command::new(program).arg("serve").env("OLLAMA_HOST", format!("127.0.0.1:{OLLAMA}")), &log)?);
        let start = Instant::now();
        while get(OLLAMA, "/api/version").is_err() {
            stopped()?;
            if start.elapsed() > Duration::from_secs(30) { return Err(format!("Ollama did not start. See {}", log.display())); }
            sleep(Duration::from_millis(300));
        }
    }
    // Ollama only runs models from its own store, so the first time it gets a copy. It checks the SHA-256 itself.
    for (file, _, sha) in files {
        let blob = format!("/api/blobs/sha256:{sha}");
        if get_head(&blob)? { continue; }
        let size = fs::metadata(file).map_err(|e| e.to_string())?.len();
        progress(&format!("Copying {:.1} GB into Ollama, the first time only", size as f64 / 1e9));
        let mut input = fs::File::open(file).map_err(|e| format!("Could not read {}: {e}", file.display()))?;
        let sent = send(OLLAMA, "POST", &blob, size, &mut input, Duration::from_secs(600));
        stopped()?;
        match sent.map_err(|e| format!("Could not copy the model into Ollama: {e}"))? {
            (200..=299, _) => {}
            (_, answer) => return Err(format!("Ollama refused the model: {}", answer["error"].as_str().unwrap_or("no reason given"))),
        }
    }
    let name = copy_name(&files[0].2);
    let list: serde_json::Map<String, Value> = files.iter().map(|(_, name, sha)| (name.clone(), format!("sha256:{sha}").into())).collect();
    let mut create = json!({ "model": name, "parameters": { "num_ctx": context }, "stream": false });
    // The same file may already be a model in Ollama, with the chat format that makes tools work. Then build on that one.
    match installed(&files[0].2) { Some(known) => create["from"] = known.into(), None => create["files"] = list.into() }
    ollama("POST", "/api/create", create, 10)?;
    let about = ollama("POST", "/api/show", json!({ "model": name }), 1)?;
    let can = |what: &str| about["capabilities"].as_array().is_some_and(|c| c.iter().any(|c| c == what));
    if !can("completion") { return Err("This model can't chat, so opencode can't use it.".into()); }
    stopped()?;
    progress("Loading");
    let loaded = Loaded { url: format!("http://127.0.0.1:{OLLAMA}/v1"), id: name.clone(), tools: can("tools"), copy: Some(name.clone()), _server: own };
    ollama("POST", "/api/generate", json!({ "model": name, "stream": false }), 15)?;
    stopped()?;
    let (_, now) = get(OLLAMA, "/api/ps")?;
    let gb = |key: &str| now["models"].as_array().into_iter().flatten().find(|m| m["name"] == name.as_str()).and_then(|m| m[key].as_f64()).unwrap_or(0.0) / 1073741824.0;
    let (all, card) = (gb("size"), gb("size_vram"));
    // Returning drops the model, which unloads it
    if all - card > ram_limit {
        return Err(format!("This model needs {:.1} GB of RAM, more than the {ram_limit:.0} GB you allow. Nothing stays loaded. Choose a shorter context or a smaller file, or change the limit in Strawsherry under Settings.", all - card));
    }
    progress(&if card == 0.0 && all > 0.0 { format!("Loaded on the processor, {all:.1} GB of RAM. Most models are made for graphics cards, so this one can be very slow here. The first answer can take minutes.") } else if all - card > 0.1 { format!("Loaded. {:.1} of {all:.1} GB did not fit on the graphics card, so it is slower.", all - card) } else { format!("Loaded, {card:.1} GB on the graphics card.") });
    Ok(loaded)
}
/// A model in Ollama, other than Strawsherry's own copies, that uses this file
fn installed(sha: &str) -> Option<String> {
    let (_, all) = get(OLLAMA, "/api/tags").ok()?;
    all["models"].as_array()?.iter().filter_map(|m| m["name"].as_str()).filter(|n| !n.starts_with("sherry:")).find(|n| {
        ollama("POST", "/api/show", json!({ "model": n }), 1).is_ok_and(|m| m["modelfile"].as_str().is_some_and(|f| f.contains(&format!("sha256-{sha}"))))
    }).map(str::to_string)
}
fn get_head(path: &str) -> Result<bool> {
    send(OLLAMA, "HEAD", path, 0, &mut io::empty(), Duration::from_secs(10)).map(|(status, _)| status == 200).map_err(|e| format!("Ollama did not answer: {e}"))
}
