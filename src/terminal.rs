// `sherry <name>`: loads a model, runs opencode in this terminal with that model only, and unloads it afterwards.
// Image and video models open Comfy Desktop instead.
use crate::{engine, settings, system, tools};
use serde_json::{Value, json};
use std::{fs, io, os::windows::fs::OpenOptionsExt, path::PathBuf, process::{Command, ExitCode, Stdio}, sync::atomic::Ordering::Relaxed};
use windows_sys::Win32::System::Console::{CTRL_BREAK_EVENT, CTRL_C_EVENT, SetConsoleCtrlHandler};

pub fn fail(message: &str) -> ExitCode {
    eprintln!("{message}");
    ExitCode::FAILURE
}

// Ctrl+C stops a model that is loading. Afterwards it belongs to opencode, and Strawsherry stays so that it can unload the model.
unsafe extern "system" fn keep_running(event: u32) -> i32 {
    if event != CTRL_C_EVENT && event != CTRL_BREAK_EVENT { return 0; }
    engine::STOP.store(true, Relaxed);
    1
}

/// npm installs a .cmd wrapper. Use the program behind it, which avoids cmd's "Terminate batch job" question.
fn find_opencode() -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).find_map(|dir| {
        ["opencode.exe", r"node_modules\@opencode\cli\bin\opencode.exe"].iter().map(|p| dir.join(p)).find(|p| p.is_file())
    }).or_else(tools::opencode)
}

fn find_comfy() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join(r"Programs\Comfy Desktop\Comfy Desktop.exe")).filter(|p| p.is_file())
}

/// What the file below says while Strawsherry replaces a tool
pub const UPDATE: &str = "an update";

const FILE_SHARE_READ: u32 = 1;
const IN_USE: i32 = 32;

fn lock_text(file: &std::path::Path) -> String {
    let mut text = String::new();
    let _ = fs::OpenOptions::new().read(true).share_mode(7).open(file).and_then(|mut f| io::Read::read_to_string(&mut f, &mut text));
    text
}

/// The model a terminal has open, for the window: its name, and the GB of graphics memory in use before it was loaded
pub fn running() -> Value {
    let Ok(file) = settings::data_folder().map(|d| d.join("model.lock")) else { return Value::Null };
    let text = lock_text(&file);
    let mut lines = text.lines();
    let Some(name) = lines.next().filter(|n| *n != UPDATE) else { return Value::Null };
    // The name stays in the file afterwards; only a running Strawsherry keeps others from opening it like this
    match fs::OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(&file) {
        Err(e) if e.raw_os_error() == Some(IN_USE) => json!({ "name": name, "before": lines.next().and_then(|l| l.parse::<f64>().ok()) }),
        _ => Value::Null,
    }
}

/// Only one model may use the graphics card. The terminal that has one holds this file; Windows lets go of it when Strawsherry ends.
pub fn only_model(name: &str) -> Result<fs::File, String> {
    let file = settings::data_folder().map_err(|e| e.to_string())?.join("model.lock");
    let take = || fs::OpenOptions::new().write(true).create(true).truncate(true).share_mode(FILE_SHARE_READ).open(&file);
    let mut lock = take();
    // The window looks at the file for a moment every 2 seconds
    for _ in 0..3 {
        if !matches!(&lock, Err(e) if e.raw_os_error() == Some(IN_USE)) { break; }
        std::thread::sleep(std::time::Duration::from_millis(50));
        lock = take();
    }
    match lock {
        Ok(mut lock) => io::Write::write_all(&mut lock, name.as_bytes()).map(|()| lock).map_err(|e| e.to_string()),
        Err(e) if e.raw_os_error() == Some(IN_USE) => {
            let text = lock_text(&file);
            let other = text.lines().next().unwrap_or_default();
            if other == UPDATE { return Err("Strawsherry is installing an update. Try again when it is done.".into()); }
            Err(format!("{} is open in another terminal, and only one model fits on the graphics card. Close opencode there first.", if other.is_empty() { "A model" } else { other }))
        }
        Err(e) => Err(format!("{}: {e}", file.display())),
    }
}

/// What opencode is told for this session only. The user's own opencode settings are not changed.
fn opencode_config(model: &Value, loaded: &engine::Loaded) -> Value {
    let name = model["name"].as_str().unwrap_or_default();
    let context = model["ctx"].as_u64().unwrap_or(64) * 1024;
    let mut rules = Vec::new();
    let mut ask = |action: &str| rules.push(json!({ "action": action, "resource": "*", "effect": "ask" }));
    if model["askEdit"] == true { ask("edit"); }
    if model["askRun"] == true { ask("shell"); }
    // webfetch also covers fetch inside opencode's `execute` tool
    if model["askWeb"] == true { ask("webfetch"); ask("websearch"); }
    if model["careful"] == true { ask("external_directory"); }
    json!({
        "model": format!("sherry/{name}"),
        "providers": { "sherry": {
            "name": "Strawsherry", "package": "@opencode/ai/providers/openai-compatible", "settings": {
                "baseURL": loaded.url, "apiKey": "local",
                // A processor can read a long prompt for longer than the 5 minutes opencode waits by itself
                "headerTimeout": 3_600_000
            },
            "models": { name: {
                "name": model["title"], "modelID": loaded.id,
                "capabilities": { "tools": loaded.tools, "input": ["text"], "output": ["text"] },
                "limit": { "context": context, "output": (context / 4).min(16384) }
            } }
        } },
        // No other provider, so nothing of this session can go to a model on the internet
        "policies": [
            { "action": "provider.use", "resource": "*", "effect": "deny" },
            { "action": "provider.use", "resource": "sherry", "effect": "allow" }
        ],
        "permissions": rules
    })
}

pub fn run(args: &[String]) -> ExitCode {
    let code = start(args);
    // The window opens a terminal that would close before an error can be read
    if code != ExitCode::SUCCESS && std::env::var_os("SHERRY_WAIT").is_some() {
        eprintln!("\nPress Enter to close.");
        let _ = io::stdin().read_line(&mut String::new());
    }
    code
}

fn start(args: &[String]) -> ExitCode {
    let settings = match settings::load() {
        Ok(s) => s,
        Err(e) => return fail(&format!("Could not read Strawsherry's settings. {e}")),
    };
    let models = settings["models"].as_array().map(Vec::as_slice).unwrap_or_default();
    let text = |m: &Value, key: &str| m[key].as_str().unwrap_or_default().to_string();
    let name = args[0].as_str();
    if matches!(name, "help" | "--help" | "-h" | "list") {
        println!("sherry          open the window\nsherry <name>   load a model and open opencode here\n\nModels:");
        models.iter().for_each(|m| println!("  {:<24} {:<8} {}", text(m, "name"), text(m, "engine"), text(m, "title")));
        return ExitCode::SUCCESS;
    }
    let Some(model) = models.iter().find(|m| m["name"] == name) else {
        return fail(&format!("There is no model called \"{name}\". Type `sherry list` to see them."));
    };
    let mut lock = match only_model(name) {
        Ok(l) => l,
        Err(e) => return fail(&e),
    };
    if model["engine"] == "ComfyUI" { return comfy(model); }
    if model["engine"] == "BASALT" && !system::blackwell() {
        return fail(&format!("{name} won't run on this PC. This version needs an RTX 50-series card. Look for a GGUF version of the model."));
    }
    if system::is_running("Comfy Desktop.exe") {
        return fail("Comfy Desktop is open and may be using the graphics card. Close it first.");
    }
    // These would get around the questions, or send the session to another server
    let extra = &args[1..];
    let given = |flag: &str| extra.iter().any(|a| a == flag || a.starts_with(&format!("{flag}=")));
    if given("--server") { return fail("Strawsherry starts opencode with its own server, so --server can't be used here."); }
    let careful = model["careful"] == true;
    if careful && given("--auto") { return fail("--auto is not allowed with an uncensored model. It always asks before edits, commands and internet use."); }
    let Some(opencode) = find_opencode() else {
        return fail("opencode is not installed. Open Strawsherry and install it under Settings.");
    };
    if let Err(e) = engine::files(model) { return fail(&e); }
    unsafe { SetConsoleCtrlHandler(Some(keep_running), 1) };
    engine::empty_ollama();
    let now = system::usage();
    if let (Some(all), Some(free)) = (now["vram"].as_f64(), now["vramFree"].as_f64()) {
        // For the window, which shows how much of the card this model takes
        let _ = io::Write::write_all(&mut lock, format!("\n{:.3}", all - free).as_bytes());
    }
    if let (Some(need), Some(free)) = (model["need"].as_f64(), now["vramFree"].as_f64()) && need > free {
        println!("{name} needs about {need:.1} GB on the graphics card, but {free:.1} GB is free. Closing other projects helps.");
    }
    println!("Loading {} with {}{}. Ctrl+C stops it.", text(model, "title"), text(model, "engine"), model["ctx"].as_u64().map(|k| format!(", {k}K context")).unwrap_or_default());
    let loaded = match engine::load(model, settings::ram_limit(&settings)) {
        Ok(l) => l,
        Err(e) => return fail(&e),
    };
    if !loaded.tools { println!("This model can't use tools, so opencode can only chat with it. It can't read or change files."); }
    let mut command = Command::new(&opencode);
    // Its own server, because opencode's shared one would keep other settings
    command.arg("--standalone").args(extra).env("OPENCODE_CONFIG_CONTENT", opencode_config(model, &loaded).to_string());
    if careful {
        // A project's own opencode settings could switch the questions off, and so could an earlier "always allow" for another model
        command.env("OPENCODE_DISABLE_PROJECT_CONFIG", "1");
        match settings::data_folder() {
            Ok(d) => { command.env("XDG_DATA_HOME", d.join("careful")); }
            Err(e) => return fail(&e.to_string()),
        }
    }
    // Strawsherry updates its own copy. By itself, opencode could update another copy on this PC instead.
    if Some(&opencode) == tools::opencode().as_ref() { command.env("OPENCODE_DISABLE_AUTOUPDATE", "1"); }
    let result = command.status();
    drop(loaded);
    drop(lock);
    println!("{name} is unloaded.");
    match result {
        Ok(s) if s.success() => ExitCode::SUCCESS,
        Ok(s) => ExitCode::from(s.code().and_then(|c| u8::try_from(c).ok()).unwrap_or(1)),
        Err(e) => fail(&format!("Could not start opencode: {e}")),
    }
}

/// Comfy Desktop keeps its own settings, so the user adds the folders and the startup argument there once.
fn comfy(model: &Value) -> ExitCode {
    let Some(program) = find_comfy() else { return fail("Comfy Desktop is not installed. Open Strawsherry and install it under Settings.") };
    engine::empty_ollama();
    match engine::files(model) {
        Ok(_) => println!("In Comfy Desktop, Desktop settings > Shared folders must list this models folder:\n  {}", model["at"].as_str().unwrap_or_default()),
        Err(e) => println!("{e}"),
    }
    println!("Each build needs --disable-fast-disk under Startup arguments, so models are not streamed from the SSD.");
    println!("Close Comfy Desktop to free the graphics card.");
    // Without this it would keep writing its log into this terminal
    match Command::new(program).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn() {
        Ok(_) => ExitCode::SUCCESS,
        Err(e) => fail(&format!("Could not open Comfy Desktop: {e}")),
    }
}
