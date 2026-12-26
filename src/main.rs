// One program, two uses: with no arguments it opens the window, with a model name it works in the terminal.
mod account;
mod downloads;
mod engine;
mod hub;
mod settings;
mod system;
mod terminal;
mod tools;
mod window;

use std::os::windows::process::CommandExt;
use std::process::{Command, ExitCode, Stdio};
use windows_sys::Win32::{
    Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation},
    System::{
        Console::{GetConsoleProcessList, GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE},
        Threading::DETACHED_PROCESS,
    },
};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !args.is_empty() {
        return terminal::run(&args);
    }
    let mut id = 0u32;
    if unsafe { GetConsoleProcessList(&mut id, 1) } > 0 {
        // Started from a terminal: open the window on its own, so the terminal is free again
        // The window must not hold the terminal's input or output, or the terminal would wait for it to close
        for id in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
            unsafe { SetHandleInformation(GetStdHandle(id), HANDLE_FLAG_INHERIT, 0) };
        }
        let started = std::env::current_exe().and_then(|exe| {
            Command::new(exe).creation_flags(DETACHED_PROCESS)
                .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
        });
        return match started {
            Ok(_) => ExitCode::SUCCESS,
            Err(e) => terminal::fail(&format!("Could not open the Strawsherry window: {e}")),
        };
    }
    if let Err(e) = window::open() {
        window::show_error(&format!("Strawsherry could not open its window. {e}"));
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}
