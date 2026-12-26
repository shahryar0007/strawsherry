// Installs the programs Strawsherry relies on. BASALT and opencode go in Strawsherry's own folder, pinned to a version and SHA-256.
// An update takes the SHA-256 from the files that their makers publish with the new version. Nothing here starts without the user.
// Ollama and Comfy Desktop have installers of their own, which Windows' package manager (winget) downloads, checks and runs.
use crate::{hub, terminal, downloads, downloads::{End, Job, Part}, settings, system};
use serde_json::Value;
use std::{fs, os::windows::process::CommandExt, path::{Path, PathBuf}, process::Command};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

/// Strawsherry's own GitHub project, for its update notice
pub const REPO: &str = "shahryar0007/strawsherry";
const PROJECTS: [(&str, &str); 5] = [("opencode", "anomalyco/opencode"), ("basalt", "jesdga95/basalt"), ("ollama", "ollama/ollama"), ("comfy", "Comfy-Org/Comfy-Desktop"), ("sherry", REPO)];

const BASALT: &str = "0.11.0";
const OPENCODE: &str = "2.6.7";
type File = (&'static str, u64, &'static str);
// The "baseline" build also runs on processors without AVX2
const OPENCODE_ZIP: &str = "opencode-windows-x64-baseline.zip";
const OPENCODE_FILE: File = ("github.com/anomalyco/opencode/releases/download/v2.6.7/opencode-windows-x64-baseline.zip", 131273531, "3c983d26dba540fd984ba5c49af219ac5dc59067ee45ed3b293e500b6dbd3ea6");
const UV: File = ("github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip", 15809813, "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f");
const FILES: [File; 3] = [
    ("github.com/jesdga95/basalt/releases/download/v0.11.0/basalt-v0.11.0-windows-x64.zip", 106434979, "9858b53058cb57808cb44b49049cc90360767dee3efe430eceeefa06fdb1db65"),
    UV,
    ("developer.download.nvidia.com/compute/cuda/redist/libcublas/windows-x86_64/libcublas-windows-x86_64-13.11.0.59-archive.zip", 382834265, "4519f1f5e6db7659b2b586cdfbdffa27a1f67366b47f62adbf31a41b8c088ee8"),
];

fn tools() -> Result<PathBuf, String> { Ok(settings::sherry_folder().map_err(|e| e.to_string())?.join("tools")) }
pub fn basalt() -> Result<PathBuf, String> { Ok(tools()?.join("basalt")) }

/// The installed version. The note is written last, so a half-finished installation doesn't count.
pub fn version(tool: &str) -> Option<String> {
    fs::read_to_string(tools().ok()?.join(tool).join("sherry-installed.txt")).ok().map(|v| v.trim().to_string())
}
pub fn basalt_version() -> Option<String> { version("basalt") }

/// Strawsherry's own opencode, used when the user has none
pub fn opencode() -> Option<PathBuf> {
    version("opencode")?;
    Some(tools().ok()?.join(r"opencode\opencode.exe")).filter(|p| p.is_file())
}

/// Ollama from PATH, or where its installer puts it: a terminal that was already open doesn't know a new PATH
pub fn ollama() -> Option<PathBuf> {
    let usual = std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join(r"Programs\Ollama"));
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).chain(usual).map(|d| d.join("ollama.exe")).find(|p| p.is_file())
}

fn parts(files: &[File]) -> Vec<Part> { files.iter().map(|(from, size, sha)| Part::fixed(from, *size, sha)).collect() }

/// Starts an installation as a job. Returns the name to look for in the list of jobs.
pub fn install(tool: &str) -> Result<String, String> {
    if version(tool).is_some() { return Err("This is already installed.".into()); }
    match tool {
        "basalt" => place(tool, BASALT, parts(&FILES), None),
        "opencode" => place(tool, OPENCODE, parts(&[OPENCODE_FILE]), None),
        "ollama" => Ok(winget("Ollama.Ollama", None)),
        "comfy" => Ok(winget("Comfy.ComfyUI-Desktop", None)),
        _ => Err("Strawsherry doesn't know this tool.".into()),
    }
}

/// The newest version of each tool, asked from GitHub all at once. A tool that can't be checked is left out.
pub fn newest() -> Value {
    let asked: Vec<_> = PROJECTS.into_iter().filter(|(_, project)| !project.is_empty()).map(|(tool, project)| (tool, std::thread::spawn(move || hub::newest(project)))).collect();
    asked.into_iter().filter_map(|(tool, answer)| Some((tool.to_string(), Value::from(answer.join().ok()??)))).collect::<serde_json::Map<_, _>>().into()
}

/// Starts an update as a job, like `install`. The user's own opencode is not Strawsherry's to change.
pub fn update(tool: &str) -> Result<String, String> {
    let lock = terminal::only_model(terminal::UPDATE).map_err(|_| "A model is open in a terminal. Close it first, then update.")?;
    match tool {
        "ollama" => return Ok(winget("Ollama.Ollama", Some(lock))),
        "comfy" if system::is_running("Comfy Desktop.exe") => return Err("Close Comfy Desktop first, then update.".into()),
        "comfy" => return Ok(winget("Comfy.ComfyUI-Desktop", Some(lock))),
        "basalt" | "opencode" => {}
        _ => return Err("Strawsherry doesn't know this tool.".into()),
    }
    let now = version(tool).ok_or("Strawsherry didn't install this one, so it can't update it.")?;
    let project = PROJECTS.iter().find(|(t, _)| *t == tool).map(|(_, p)| *p).unwrap_or_default();
    let new = hub::newest(project).ok_or("Could not reach GitHub. Check your internet connection.")?;
    if new == now { return Err("This is already the newest version.".into()); }
    let release = format!("github.com/{project}/releases/download/v{new}");
    let odd = |file: &str| format!("Version {new} can't be checked: its {file} is not what Strawsherry expects. Look for a newer Strawsherry.");
    let sha256 = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
    if tool == "opencode" {
        // A new main version may need other settings than Strawsherry gives it
        if new.split('.').next() != OPENCODE.split('.').next() { return Err(format!("opencode {new} is a new main version. It needs a newer Strawsherry.")); }
        let sums = hub::release_text(&format!("{release}/SHA256SUMS"))?;
        let sha = sums.lines().filter_map(|l| l.split_once(' ')).find(|(_, file)| file.trim_start_matches([' ', '*']).trim() == OPENCODE_ZIP).map(|(sha, _)| sha).filter(|s| sha256(s)).ok_or_else(|| odd("SHA256SUMS"))?;
        let address = format!("{release}/{OPENCODE_ZIP}");
        return place(tool, &new, vec![Part::fixed(&address, hub::release_size(&address)?, sha)], Some(lock));
    }
    let about: Value = serde_json::from_str(&hub::release_text(&format!("{release}/release.json"))?).map_err(|_| odd("release.json"))?;
    let asset = about["assets"].as_array().into_iter().flatten().find(|a| a["platform"] == "windows-x64").ok_or_else(|| odd("release.json"))?;
    let (Some(file), Some(size), Some(sha)) = (asset["name"].as_str().filter(|n| hub::valid_word(n)), asset["size"].as_u64(), asset["sha256"].as_str().filter(|s| sha256(s))) else { return Err(odd("release.json")) };
    // NVIDIA's library from the first installation fits every BASALT made for the same main version of CUDA
    if !asset["cuda_version"].as_str().is_some_and(|v| v.starts_with("13.")) { return Err(format!("BASALT {new} needs another version of NVIDIA's CUDA library. It needs a newer Strawsherry.")); }
    let mut files = vec![Part::fixed(&format!("{release}/{file}"), size, sha)];
    if !tools()?.join("uv.exe").is_file() { files.push(Part::fixed(UV.0, UV.1, UV.2)); }
    place(tool, &new, files, Some(lock))
}

/// Downloads the files, unpacks them and puts them in place of an earlier version. If that fails, the earlier one comes back.
/// With `lock` this is an update, and no model can be opened until it ends.
fn place(tool: &str, version: &str, parts: Vec<Part>, lock: Option<fs::File>) -> Result<String, String> {
    let (tools, tool, version) = (tools()?, tool.to_string(), version.to_string());
    let store = tools.join("downloads").join(format!("{tool}-{version}"));
    let folder = store.display().to_string();
    let result = folder.clone();
    let zips: Vec<String> = parts.iter().map(|p| p.to.clone()).collect();
    downloads::download_then(&folder, parts, false, move |job| {
        let _lock = lock;
        job.set("installing");
        let (temp, target) = (tools.join("unpack").join(&tool), tools.join(&tool));
        clear(&temp)?;
        let folders = unpack(job, &zips, &store, &temp)?;
        let note = || fs::write(target.join("sherry-installed.txt"), &version).map_err(fail("Could not finish"));
        if tool == "basalt" {
            let new = folders[0].join(zips[0].trim_end_matches(".zip"));
            add_cublas(&new, folders.get(2).map(|f| f.join(name(FILES[2].0).trim_end_matches(".zip"))), &target)?;
            if let Some(uv) = folders.get(1) { fs::copy(uv.join("uv.exe"), tools.join("uv.exe")).map_err(fail("Could not place uv"))?; }
            swap(&new, &target, || {
                job.go_on()?;
                // Exactly the packages BASALT pins, checked against its own list. Python comes from this PC, or uv fetches one into tools.
                run(Command::new(tools.join("uv.exe")).args(["sync", "--locked", "--no-default-groups", "--link-mode", "copy"]).current_dir(&target)
                    .env("UV_CACHE_DIR", temp.join("cache")).env("UV_PYTHON_INSTALL_DIR", tools.join("python")).env("UV_NO_CONFIG", "1").env_remove("VIRTUAL_ENV"))?;
                run(Command::new(target.join(r"bin\basalt.exe")).arg("--version").current_dir(&target))?;
                note()
            })?;
        } else {
            swap(&folders[0], &target, || { run(Command::new(target.join("opencode.exe")).arg("--version"))?; note() })?;
        }
        // Only leftovers from here on, so a problem with them is not a failed installation
        let _ = fs::remove_dir_all(&temp);
        let _ = fs::remove_dir_all(&store);
        for folder in ["unpack", "downloads"] { let _ = fs::remove_dir(tools.join(folder)); }
        Ok(())
    })?;
    Ok(result)
}

fn fail(what: &'static str) -> impl Fn(std::io::Error) -> End { move |e| End::Failed(format!("{what}: {e}")) }
fn clear(dir: &Path) -> Result<(), End> {
    if dir.exists() { fs::remove_dir_all(dir).map_err(fail("Could not clear an earlier installation")) } else { Ok(()) }
}

fn swap(new: &Path, target: &Path, finish: impl FnOnce() -> Result<(), End>) -> Result<(), End> {
    let old = target.with_extension("old");
    clear(&old)?;
    let had = target.exists();
    if had { fs::rename(target, &old).map_err(fail("The earlier version is in use. Close the programs that use it, then try again"))?; }
    let result = fs::rename(new, target).map_err(fail("Could not place the files")).and_then(|()| finish());
    if !had { return result; }
    if result.is_err() {
        clear(target)?;
        fs::rename(&old, target).map_err(fail("Could not bring back the earlier version"))?;
    } else { let _ = fs::remove_dir_all(old); }
    result
}

/// Each file in a numbered folder of its own
fn unpack(job: &Job, zips: &[String], store: &Path, temp: &Path) -> Result<Vec<PathBuf>, End> {
    zips.iter().enumerate().map(|(i, zip)| {
        job.go_on()?;
        let into = temp.join(i.to_string());
        fs::create_dir_all(&into).map_err(fail("Could not unpack"))?;
        // Windows' own tar, by its full path, also opens zip files and refuses names that leave the folder
        run(Command::new(system::folder().join("tar.exe")).arg("-xf").arg(store.join(zip)).arg("-C").arg(&into))?;
        Ok(into)
    }).collect()
}

/// BASALT finds NVIDIA's two libraries beside its program. They come from NVIDIA's download, or from the version being replaced.
fn add_cublas(new: &Path, nvidia: Option<PathBuf>, old: &Path) -> Result<(), End> {
    let (libraries, license) = match &nvidia { Some(n) => (n.join(r"bin\x64"), n.join("LICENSE")), None => (old.join("bin"), old.join("LICENSE-cuBLAS.txt")) };
    for dll in ["cublas64_13.dll", "cublasLt64_13.dll"] {
        fs::copy(libraries.join(dll), new.join("bin").join(dll)).map_err(fail("NVIDIA's library is incomplete"))?;
    }
    if license.exists() { fs::copy(license, new.join("LICENSE-cuBLAS.txt")).map_err(fail("Could not keep NVIDIA's licence"))?; }
    Ok(())
}

/// Installs a program for this Windows user. winget checks the installer's SHA-256.
/// Without `lock` a version that is already here stays as it is; with it, this is an update.
fn winget(id: &'static str, lock: Option<fs::File>) -> String {
    const ALREADY_INSTALLED: u32 = 0x8A15_0061;
    const NO_UPDATE: u32 = 0x8A15_002B;
    downloads::run(id, move |_| {
        let lock = lock;
        let program = std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join(r"Microsoft\WindowsApps\winget.exe")).filter(|p| p.symlink_metadata().is_ok())
            .ok_or_else(|| End::Failed("Windows' package manager (winget) is missing. Install \"App Installer\" from the Microsoft Store, then try again.".into()))?;
        let out = Command::new(program).args(if lock.is_some() { &["upgrade"][..] } else { &["install", "--no-upgrade"] }).args(["--id", id, "--exact", "--source", "winget", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"])
            .creation_flags(CREATE_NO_WINDOW).output().map_err(fail("Could not start winget"))?;
        let code = out.status.code().unwrap_or(-1) as u32;
        if code == 0 || code == ALREADY_INSTALLED { return Ok(()); }
        if code == NO_UPDATE { return Err(End::Failed("Windows' package manager doesn't offer the new version yet. Try again in a day or two, or use the program's own update.".into())); }
        // It draws progress bars in the same output; only its last real sentence is of use
        let text = String::from_utf8_lossy(&out.stdout);
        let last = text.lines().map(|l| l.rsplit('\r').next().unwrap_or(l).trim()).rfind(|l| l.chars().filter(|c| c.is_alphabetic()).count() > 8).unwrap_or("no reason given");
        Err(End::Failed(format!("winget could not install it: {last} (error {code:#x})")))
    });
    id.into()
}

fn name(from: &str) -> &str { from.rsplit('/').next().unwrap_or(from) }

fn run(command: &mut Command) -> Result<(), End> {
    let program = command.get_program().to_string_lossy().into_owned();
    let out = command.creation_flags(CREATE_NO_WINDOW).output().map_err(|e| End::Failed(format!("Could not start {program}: {e}")))?;
    if out.status.success() { return Ok(()); }
    let text = String::from_utf8_lossy(&out.stderr);
    let text = text.trim();
    let cut = text.char_indices().rev().nth(400).map_or(0, |(i, _)| i);
    Err(End::Failed(format!("Installing stopped in {}: {}", Path::new(&program).file_name().unwrap_or_default().to_string_lossy(), &text[cut..])))
}

/// 8080, or the next port that no other program on this PC uses
pub fn free_port() -> Result<u16, String> {
    (8080..8100).find(|p| std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok()).ok_or("Ports 8080 to 8099 are all in use by other programs.".into())
}

/// BASALT's own check of this PC. Loads no model.
pub fn check_basalt() -> Result<(bool, String), String> {
    let folder = basalt()?;
    let out = Command::new(folder.join(r"bin\basalt.exe")).args(["doctor", "--port", &free_port()?.to_string()]).current_dir(&folder).creation_flags(CREATE_NO_WINDOW).output()
        .map_err(|e| format!("Could not start BASALT: {e}"))?;
    Ok((out.status.success(), format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)).trim().to_string()))
}
