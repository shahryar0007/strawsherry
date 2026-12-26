// Reads this PC. Live figures come straight from Windows and the NVIDIA driver, so nothing is started every two seconds.
use serde_json::{Value, json};
use std::{ffi::c_void, io, mem, os::windows::process::CommandExt, path::PathBuf, process::Command, sync::{Mutex, OnceLock}};
use windows_sys::Win32::{
    Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS},
        LibraryLoader::{GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExA},
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::{CREATE_NO_WINDOW, GetSystemTimes},
    },
};

const GB: f64 = 1073741824.0;

/// Runs one of the files in scripts/, which are packed inside the program, and returns the JSON it prints.
pub fn script(text: &str, env: &[(&str, &str)]) -> io::Result<Value> {
    let out = Command::new("powershell.exe")
        .args(["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", "Invoke-Expression $env:SHERRY_SCRIPT"])
        .env("SHERRY_SCRIPT", text).envs(env.iter().copied()).creation_flags(CREATE_NO_WINDOW).output()?;
    serde_json::from_slice(&out.stdout).map_err(|_| io::Error::other(String::from_utf8_lossy(&out.stderr).into_owned()))
}

#[repr(C)]
#[derive(Default)]
struct GpuMemory { total: u64, free: u64, used: u64 }
type GetMemory = unsafe extern "C" fn(*mut c_void, *mut GpuMemory) -> i32;
#[derive(Clone, Copy)]
struct Card { device: usize, memory: GetMemory, blackwell: bool }

/// The driver's own library (NVML), opened once. The device pointer is kept as a number so threads can share it.
fn card() -> Option<Card> {
    static NVML: OnceLock<Option<Card>> = OnceLock::new();
    *NVML.get_or_init(|| unsafe {
        let lib = LoadLibraryExA(c"nvml.dll".as_ptr().cast(), std::ptr::null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32);
        if lib.is_null() { return None; }
        let find = |name: &std::ffi::CStr| GetProcAddress(lib, name.as_ptr().cast());
        let init: unsafe extern "C" fn() -> i32 = mem::transmute(find(c"nvmlInit_v2")?);
        let handle: unsafe extern "C" fn(u32, *mut *mut c_void) -> i32 = mem::transmute(find(c"nvmlDeviceGetHandleByIndex_v2")?);
        let memory: GetMemory = mem::transmute(find(c"nvmlDeviceGetMemoryInfo")?);
        let compute: unsafe extern "C" fn(*mut c_void, *mut i32, *mut i32) -> i32 = mem::transmute(find(c"nvmlDeviceGetCudaComputeCapability")?);
        let (mut device, mut major, mut minor) = (std::ptr::null_mut(), 0, 0);
        if init() != 0 || handle(0, &mut device) != 0 { return None; }
        let blackwell = compute(device, &mut major, &mut minor) == 0 && major == 12;
        Some(Card { device: device as usize, memory, blackwell })
    })
}

/// Whether BASALT can use the card: RTX 50-series, and workstation cards of the same generation (Blackwell, CUDA compute capability 12).
/// The name can't tell: an RTX 5000 is much older, and an RTX PRO 4000 Blackwell is not.
pub fn blackwell() -> bool {
    // Tests pretend to be another card
    if let Some(major) = std::env::var_os("SHERRY_TEST_COMPUTE") { return major == "12"; }
    card().is_some_and(|c| c.blackwell)
}

/// The card's whole and free memory
fn gpu() -> Option<(f64, f64)> {
    let Card { device, memory, .. } = card()?;
    let mut m = GpuMemory::default();
    (unsafe { memory(device as *mut c_void, &mut m) } == 0).then_some((m.total as f64 / GB, m.free as f64 / GB))
}

/// Processor use since the last call, in percent
fn cpu() -> Option<f64> {
    static LAST: Mutex<(u64, u64)> = Mutex::new((0, 0));
    let mut t: [FILETIME; 3] = unsafe { mem::zeroed() };
    let [idle, kernel, user] = &mut t;
    if unsafe { GetSystemTimes(idle, kernel, user) } == 0 { return None; }
    let [idle, kernel, user] = t.map(|f| (f.dwHighDateTime as u64) << 32 | f.dwLowDateTime as u64);
    let all = kernel + user; // kernel time includes idle time
    let mut last = LAST.lock().ok()?;
    let (di, da) = (idle.saturating_sub(last.0), all.saturating_sub(last.1));
    *last = (idle, all);
    (da > 0).then(|| (100.0 * (1.0 - di as f64 / da as f64)).max(0.0))
}

/// Windows' own programs, by their full path
pub fn folder() -> PathBuf {
    PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join("System32")
}

pub fn is_running(program: &str) -> bool {
    unsafe {
        let list = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if list == INVALID_HANDLE_VALUE { return false; }
        let mut p: PROCESSENTRY32W = mem::zeroed();
        p.dwSize = mem::size_of::<PROCESSENTRY32W>() as u32;
        let (mut more, mut found) = (Process32FirstW(list, &mut p), false);
        while more != 0 && !found {
            let end = p.szExeFile.iter().position(|c| *c == 0).unwrap_or(p.szExeFile.len());
            found = String::from_utf16_lossy(&p.szExeFile[..end]).eq_ignore_ascii_case(program);
            more = Process32NextW(list, &mut p);
        }
        CloseHandle(list);
        found
    }
}

pub fn usage() -> Value {
    let mut m: MEMORYSTATUSEX = unsafe { mem::zeroed() };
    m.dwLength = mem::size_of::<MEMORYSTATUSEX>() as u32;
    unsafe { GlobalMemoryStatusEx(&mut m) };
    let g = gpu();
    json!({ "cpu": cpu(), "ram": m.ullTotalPhys as f64 / GB, "ramFree": m.ullAvailPhys as f64 / GB,
            "vram": g.map(|g| g.0), "vramFree": g.map(|g| g.1) })
}
