//! How a run ends, and whether another begins. The Node bot has two processes for this: the agent,
//! and `agent_process.js` that watches it, journals how it ended and starts it again. Here the bot
//! is one process, so it writes its own last line and, when it should live again, becomes a fresh copy
//! of itself: everything that matters is on disk (`companion.json`, the conversation), and a new
//! process is the one restart that leaves nothing half alive behind.
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Instant;

use companion::monitor::journal::append_line;
use serde_json::json;

/// A bot that died sooner than this after its start is in a crash loop, and is not started again.
const LIVED_ENOUGH_MS: u128 = 10_000;

struct Run {
    started: Instant,
    journal: PathBuf,
}

static RUN: OnceLock<Run> = OnceLock::new();
/// Settings a client gave for the next life (`set-agent-settings`), handed over as `SETTINGS_JSON`.
static NEXT_SETTINGS: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Where the command was typed: the next life is started from there, so that its arguments mean the same.
static LAUNCHED_FROM: OnceLock<PathBuf> = OnceLock::new();

pub fn launched_from(dir: PathBuf) {
    let _ = LAUNCHED_FROM.set(dir);
}

/// Call once the name of the bot is known: from then on an end is journalled.
pub fn begin(root: &Path, name: &str) {
    let _ = RUN.set(Run { started: Instant::now(), journal: root.join(format!("bots/{name}/events.jsonl")) });
}

pub fn settings_for_next_life(settings: String) {
    *NEXT_SETTINGS.lock().unwrap() = Some(settings);
}

/// The record `agent_process.js` writes when the agent's process is gone.
fn journal_exit(run: &Run, level: &str, code: i32, message: &str) {
    let now = chrono::Utc::now();
    append_line(&run.journal, &json!({ "type": "process_exit", "t": now.to_rfc3339_opts(chrono::SecondsFormat::Millis, true), "ms": now.timestamp_millis(), "level": level, "session": "mindserver", "code": code, "signal": null, "message": message }));
}

/// End this run with the exit code the Node agent would have had: 0 is a stop, 1 an end that deserves
/// another life (a crash, a lost game, a restart someone asked for), more than 1 a final one.
pub fn end(code: i32) -> ! {
    let Some(run) = RUN.get() else { std::process::exit(code) };
    println!("Agent process exited with code {code}");
    let lived = run.started.elapsed().as_millis() >= LIVED_ENOUGH_MS;
    let restarting = code == 1 && lived;
    journal_exit(run, "info", code, if restarting { "restarting the agent" } else { "not restarted" });
    if code == 1 && !lived {
        eprintln!("Agent process exited too quickly and will not be restarted.");
        journal_exit(run, "error", code, "crash loop: the agent died within 10 s of its start and is not restarted");
    }
    if !restarting {
        std::process::exit(code);
    }
    println!("Restarting agent...");
    let error = start_again();
    eprintln!("The bot could not start again: {error}");
    std::process::exit(code)
}

/// Become a fresh process with the same command line, told to take its memory up. Only returns on failure.
fn start_again() -> std::io::Error {
    let exe = match std::env::current_exe() {
        Ok(exe) => exe,
        Err(error) => return error,
    };
    let mut command = std::process::Command::new(exe);
    command.args(std::env::args().skip(1).filter(|arg| arg != "--load-memory" && arg != "-l")).arg("--load-memory");
    if let Some(dir) = LAUNCHED_FROM.get() {
        command.current_dir(dir);
    }
    if let Some(settings) = NEXT_SETTINGS.lock().unwrap().take() {
        command.env("SETTINGS_JSON", settings);
    }
    #[cfg(unix)]
    {
        // The sockets of this process (the body's, the MindServer's) close with it: the body exits, the port is free again.
        std::os::unix::process::CommandExt::exec(&mut command)
    }
    #[cfg(not(unix))]
    {
        match command.status() {
            Ok(status) => std::process::exit(status.code().unwrap_or(1)),
            Err(error) => error,
        }
    }
}
