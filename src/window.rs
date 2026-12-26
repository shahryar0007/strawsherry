// The window. Closing it ends the program completely. The page calls the commands below directly: no server, no open port.
use crate::{account, downloads, downloads::{Part, Progress}, engine, hub, settings, system, tools as programs};
use serde_json::{Value, json};
use std::{collections::HashMap, fs, io, io::Write, os::windows::{fs::OpenOptionsExt, process::CommandExt}, process::Command};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use windows_sys::Win32::System::{Console::{STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, SetStdHandle}, Threading::CREATE_NEW_CONSOLE};
use windows_sys::Win32::UI::WindowsAndMessaging::{IDYES, MB_ICONERROR, MB_YESNO, MessageBoxW, SW_RESTORE, SetForegroundWindow, ShowWindow};

type Answer = Result<Value, String>;

fn ask_windows(script: &str, env: &[(&str, &str)]) -> Answer {
    system::script(script, env).map_err(|_| "Windows did not answer. Try again.".into())
}

#[tauri::command(async)]
fn usage() -> Value {
    let mut now = system::usage();
    now["running"] = crate::terminal::running();
    now
}

#[tauri::command(async)]
fn pc() -> Answer {
    let mut pc = ask_windows(include_str!("../scripts/hardware.ps1"), &[])?;
    pc["blackwell"] = (pc["nvidia"] == true && system::blackwell()).into();
    Ok(pc)
}

#[tauri::command(async)]
fn tools() -> Answer {
    let mut found = ask_windows(include_str!("../scripts/tools.ps1"), &[])?;
    if let Some(v) = programs::basalt_version() { found["basalt"] = v.into(); }
    if found["opencode"].is_null() && programs::opencode().is_some() { found["opencode"] = programs::version("opencode").into(); found["ownOpencode"] = true.into(); }
    Ok(found)
}

#[tauri::command(async)]
fn install(tool: &str) -> Result<String, String> { programs::install(tool) }

/// The newest published version of each tool. Installs nothing.
#[tauri::command(async)]
fn newest() -> Value { programs::newest() }

#[tauri::command(async)]
fn update(tool: &str) -> Result<String, String> { programs::update(tool) }

#[tauri::command(async)]
fn check_basalt() -> Result<(bool, String), String> { programs::check_basalt() }

#[tauri::command(async)]
fn find_files(folder: &str, parts: Vec<Part>) -> Result<(), String> { downloads::find(folder, parts) }

#[tauri::command(async)]
fn pick(title: &str, start: &str) -> Answer {
    ask_windows(include_str!("../scripts/pick-folder.ps1"), &[("SHERRY_TITLE", title), ("SHERRY_START", start)])
}

#[tauri::command(async)]
fn read_settings() -> Answer {
    let home = settings::sherry_folder().map_err(|e| e.to_string())?;
    Ok(json!({ "settings": settings::load().map_err(|e| e.to_string())?, "starting": settings::starting_models().map_err(|e| e.to_string())?, "home": home, "version": env!("CARGO_PKG_VERSION") }))
}

#[tauri::command(async)]
fn save_settings(settings: Value) -> Result<(), String> {
    settings::save(settings).map_err(|e| e.to_string())
}

/// `action` is check, add or remove. The page asks the user before add and remove.
#[tauri::command(async)]
fn path(action: &str, old: &str) -> Answer {
    let home = settings::sherry_folder().map_err(|e| e.to_string())?.display().to_string();
    if action == "add" && home.contains([';', '%']) {
        return Err("Strawsherry's folder has ; or % in its name, which PATH can't hold. Rename the folder first.".into());
    }
    ask_windows(include_str!("../scripts/path.ps1"), &[("SHERRY_ACTION", action), ("SHERRY_FOLDER", &home), ("SHERRY_OLD", old)])
}

#[tauri::command(async)]
fn look_up(repo: &str, rev: &str) -> Answer { hub::look_up(repo, rev) }

#[tauri::command(async)]
fn gguf_versions(repo: &str) -> Answer { hub::gguf_versions(repo) }

#[tauri::command(async)]
fn list_models(kind: &str, search: &str, popular: bool, cursor: &str) -> Answer { hub::list(kind, search, popular, cursor) }

#[tauri::command(async)]
fn access(repo: &str) -> Answer { account::access(repo) }

#[tauri::command(async)]
fn connected() -> bool { account::token().is_some() }

#[tauri::command(async)]
fn connect(token: &str) -> Result<String, String> { account::connect(token) }

#[tauri::command(async)]
fn disconnect() -> Result<(), String> { account::disconnect() }

/// The model's page, or the page that makes a token when `repo` is empty
#[tauri::command(async)]
fn open_page(repo: &str) -> Result<(), String> { account::open_page(repo) }

#[tauri::command(async)]
fn on_disk(folder: &str, parts: Vec<Part>) -> Result<Progress, String> { downloads::on_disk(folder, &parts) }

#[tauri::command(async)]
fn jobs() -> HashMap<String, Progress> { downloads::progress() }

#[tauri::command(async)]
fn download(folder: &str, parts: Vec<Part>, fresh: bool) -> Result<(), String> { downloads::download(folder, parts, fresh) }

#[tauri::command(async)]
fn stop(folder: &str) -> Option<Progress> { downloads::stop(folder) }

#[tauri::command(async)]
fn copy_files(from: &str, to: &str, parts: Vec<Part>) -> Result<(), String> { downloads::copy(from, to, parts) }

#[tauri::command(async)]
fn delete_files(folder: &str, parts: Vec<Part>) -> Result<(), String> { downloads::delete(folder, &parts) }

#[tauri::command(async)]
fn sort_files(from: &str, to: &str, steps: Vec<downloads::Step>) -> Result<(), String> { downloads::sort(from, to, steps) }

/// Shows a model's folder in Explorer, with the subfolders its files belong in
#[tauri::command(async)]
fn open_folder(folder: &str, subfolders: Vec<String>) -> Result<(), String> {
    downloads::make_places(folder, &subfolders)?;
    // Only a folder can be opened this way, never a program
    if !std::path::Path::new(folder).is_dir() { return Err("This folder can't be opened.".into()); }
    let explorer = system::folder().parent().map(|w| w.join("explorer.exe")).ok_or("Windows was not found.")?;
    Command::new(explorer).arg(folder).spawn().map(|_| ()).map_err(|e| format!("Could not open the folder: {e}"))
}

/// Ollama's own copy of a GGUF model, made when it was first opened
#[tauri::command(async)]
fn forget(parts: Vec<Part>) { if let Some(p) = parts.first() { engine::forget(&p.sha); } }

/// The same as typing `sherry <name>` in a new terminal in that folder
#[tauri::command(async)]
fn open_terminal(name: &str, folder: &str) -> Result<(), String> {
    let program = std::env::current_exe().map_err(|e| e.to_string())?;
    // Strawsherry's manifest keeps Windows from giving it a console, so cmd brings one. The names go in variables, so cmd reads no part of them as a command.
    let mut command = Command::new(system::folder().join("cmd.exe"));
    if !folder.is_empty() { command.current_dir(folder); }
    command.raw_arg(r#"/d /v:off /c ""%SHERRY_PROGRAM%" "%SHERRY_NAME%"""#).env("SHERRY_PROGRAM", program).env("SHERRY_NAME", name)
        .env("SHERRY_WAIT", "1").creation_flags(CREATE_NEW_CONSOLE).spawn().map(|_| ()).map_err(|e| format!("Could not open a terminal: {e}"))
}

/// Two windows would overwrite each other's settings. The open window holds this file and writes its handle in it.
/// Returns None after bringing the other window forward.
fn only_window() -> io::Result<Option<fs::File>> {
    const FILE_SHARE_READ: u32 = 1;
    const IN_USE: i32 = 32;
    fs::create_dir_all(settings::data_folder()?)?;
    let file = settings::data_folder()?.join("window.lock");
    match fs::OpenOptions::new().write(true).create(true).truncate(true).share_mode(FILE_SHARE_READ).open(&file) {
        Ok(lock) => Ok(Some(lock)),
        Err(e) if e.raw_os_error() == Some(IN_USE) => {
            // Reading must allow the other window's writing
            let mut text = String::new();
            io::Read::read_to_string(&mut fs::OpenOptions::new().read(true).share_mode(3).open(&file)?, &mut text)?;
            if let Ok(handle) = text.parse::<usize>() {
                unsafe { ShowWindow(handle as _, SW_RESTORE); SetForegroundWindow(handle as _); }
            }
            Ok(None)
        }
        Err(e) => Err(e),
    }
}

pub fn open() -> Result<(), Box<dyn std::error::Error>> {
    let Some(mut lock) = only_window()? else { return Ok(()) };
    if tauri::webview_version().is_err() {
        // Part of Windows 11 and of most Windows 10 PCs
        if ask("Strawsherry draws its window with Microsoft Edge WebView2, which is missing on this PC. Open Microsoft's download page?") { let _ = account::open_page("webview2"); }
        return Ok(());
    }
    // Started from a terminal, the window has empty input and output. A terminal it opens must get its own instead of these.
    for id in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] { unsafe { SetStdHandle(id, std::ptr::null_mut()) }; }
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![usage, pc, tools, pick, read_settings, save_settings, path,
            look_up, access, connected, connect, disconnect, open_page, on_disk, jobs, download, stop, copy_files, delete_files, sort_files, open_folder,
            find_files, gguf_versions, list_models, install, newest, update, check_basalt, forget, open_terminal])
        .setup(move |app| {
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Strawsherry").inner_size(1320.0, 880.0).min_inner_size(420.0, 480.0)
                .data_directory(settings::data_folder()?.join("webview"))
                .build()?;
            write!(lock, "{}", window.hwnd()?.0 as usize)?;
            app.manage(lock); // held until the program ends
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}

fn ask(question: &str) -> bool {
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    unsafe { MessageBoxW(std::ptr::null_mut(), wide(question).as_ptr(), wide("Strawsherry").as_ptr(), MB_YESNO | MB_ICONERROR) == IDYES }
}

/// There is no terminal to write to when the window can't open
pub fn show_error(message: &str) {
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    unsafe { MessageBoxW(std::ptr::null_mut(), wide(message).as_ptr(), wide("Strawsherry").as_ptr(), MB_ICONERROR) };
}
