// Everything the bot does and everything that goes wrong, in one stream: written to the
// journal (bots/<name>/events.jsonl), sent live to whoever listens on the MindServer
// (scripts/ask.ts), and run through the watchdog, whose warnings join the same stream.
//
// Three kinds of record, by level:
//   debug  the gestures that went through (bricks, walks, blocks put down, plans)
//   info   what the companion reports (turns, tasks, progress), gestures that failed, refusals
//   warn   what the watchdog finds suspicious, deaths, a task resumed after a restart
//   error  what should never happen: a crash, a rule or brick that throws, the LLM failing,
//          the connection lost, the process killed
// A warning or an error carries `context`: where the bot was, how it was, what it was doing.
use std::backtrace::{Backtrace, BacktraceStatus};
use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::rc::{Rc, Weak};
use std::sync::Once;
use std::time::Duration;

use chrono::DateTime;
use serde::{Deserialize, Serialize};
use tokio::task::JoinHandle;
use vocab::{ExecutorEvent, Position, Task};

use super::journal::{Journal, Level};
use super::trace::Trace;
use super::watchdog::{Sample, WarningCode, Watchdog, Watched};
use crate::js::{self, Clock};
use crate::observer::ObserverEvent;

/** `WarningCode | 'died' | 'resumed_mid_task'`. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MonitorWarningCode {
    Died,
    /** The process was restarted with a task in the queue: what it was doing may be half done. */
    ResumedMidTask,
    /** What the watchdog found. */
    #[serde(untagged)]
    Watchdog(WarningCode),
}

impl MonitorWarningCode {
    pub const fn as_str(self) -> &'static str {
        match self {
            MonitorWarningCode::Died => "died",
            MonitorWarningCode::ResumedMidTask => "resumed_mid_task",
            MonitorWarningCode::Watchdog(code) => code.as_str(),
        }
    }
}

impl From<WarningCode> for MonitorWarningCode {
    fn from(code: WarningCode) -> Self {
        MonitorWarningCode::Watchdog(code)
    }
}

impl std::fmt::Display for MonitorWarningCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/**
 * Errors raised by the agent itself. A rule that throws (`rule_failed`), a brick that throws
 * (`brick` with `why: 'threw'`) and a failed LLM call (`llm_failed`) arrive as their own
 * records at the error level: filter on `level`, not on `type`, to see every error.
 */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /** A failure nobody caught: a panic here, an exception or a rejected promise in the Node bot. The message says which. */
    Uncaught,
    /** Kicked, or the connection to the game ended. */
    Disconnected,
    /** mineflayer's own `error` event. */
    BotError,
    /** The process put itself down (action manager, stuck reflex, lost MindServer). */
    Killed,
}

impl ErrorCode {
    pub const fn as_str(self) -> &'static str {
        match self {
            ErrorCode::Uncaught => "uncaught",
            ErrorCode::Disconnected => "disconnected",
            ErrorCode::BotError => "bot_error",
            ErrorCode::Killed => "killed",
        }
    }
}

impl std::fmt::Display for ErrorCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    pub at: Option<Position>,
    pub health: Option<f64>,
    pub food: Option<f64>,
    pub air: Option<f64>,
    pub dimension: Option<String>,
    pub task: Option<Task>,
    /** The gesture under way ("companion:build"), when there is one: a task that goes silent is inside it. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub doing: Option<String>,
    /** The keys held down (forward, jump, sneak...): a body that moves with no walk under way is carried by one of them. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keys: Option<Vec<String>>,
    /** The goal the path-finder is after, when it has one. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub walking: Option<String>,
}

/** What a record says, apart from when and how loud: `Watched`, or one of the monitor's own kinds. */
// An event is made once and handed on by reference: the union stays flat, to be matched as it is written.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum MonitorPayload {
    Warning {
        code: MonitorWarningCode,
        message: String,
    },
    Error {
        code: ErrorCode,
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stack: Option<String>,
    },
    /** `node`: what runs the agent. The Node bot writes its version ("v22.11.0"), this one "companion-rs" and its own. */
    Session {
        pid: i64,
        resumed: bool,
        node: String,
    },
    /** A restart somebody asked for (code reload): the exit that follows is no accident. */
    Restart {
        reason: String,
    },
    Exit {
        code: i64,
    },
    /** Written by the MindServer (process/agent_process.js) once the agent process is gone: a hard kill or a crash loop shows here only. */
    ProcessExit {
        code: Option<i64>,
        signal: Option<String>,
        message: String,
    },
    /** What the companion, the hands and the bricks report, as it is. */
    #[serde(untagged)]
    Watched(Watched),
}

impl From<Watched> for MonitorPayload {
    fn from(watched: Watched) -> Self {
        MonitorPayload::Watched(watched)
    }
}

impl From<ObserverEvent> for MonitorPayload {
    fn from(event: ObserverEvent) -> Self {
        MonitorPayload::Watched(Watched::Observer(event))
    }
}

impl From<ExecutorEvent> for MonitorPayload {
    fn from(event: ExecutorEvent) -> Self {
        MonitorPayload::Watched(event.into())
    }
}

impl From<Trace> for MonitorPayload {
    fn from(trace: Trace) -> Self {
        MonitorPayload::Watched(Watched::Trace(trace))
    }
}

impl MonitorPayload {
    /** The `type` of the record, as it is written. */
    pub fn kind(&self) -> &'static str {
        match self {
            MonitorPayload::Warning { .. } => "warning",
            MonitorPayload::Error { .. } => "error",
            MonitorPayload::Session { .. } => "session",
            MonitorPayload::Restart { .. } => "restart",
            MonitorPayload::Exit { .. } => "exit",
            MonitorPayload::ProcessExit { .. } => "process_exit",
            MonitorPayload::Watched(watched) => watched.kind(),
        }
    }
}

/** `MonitorPayload & { seq, t, ms, level, session, context? }`: the fields of the payload first, as the TypeScript writes them. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorRecord {
    #[serde(flatten)]
    pub payload: MonitorPayload,
    pub seq: u64,
    /** ISO time, to read; `ms` to compute with. */
    pub t: String,
    pub ms: i64,
    pub level: Level,
    /** One per agent process: a restart starts a new session. */
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context: Option<Context>,
}

/** Sends a record to live watchers. One that fails says so by its answer, which is not listened to: the record is in the journal. */
pub type Broadcast = Box<dyn Fn(&MonitorRecord) -> anyhow::Result<()>>;

#[derive(Default)]
pub struct MonitorOptions {
    /** The journal file; none in tests. */
    pub path: Option<PathBuf>,
    /** Sends a record to live watchers. */
    pub broadcast: Option<Broadcast>,
    pub now: Option<Clock>,
}

/** How often the bot is looked at when nothing is reported. */
pub const SAMPLE_MS: u64 = 2000;

/** How loud a record is, from what it says. */
pub fn level_of(payload: &MonitorPayload) -> Level {
    match payload {
        MonitorPayload::Warning { .. } => Level::Warn,
        MonitorPayload::Error { .. } => Level::Error,
        MonitorPayload::Watched(Watched::Observer(event)) => match event {
            ObserverEvent::WikiFailed { .. } => Level::Warn,
            ObserverEvent::LlmFailed { .. } => Level::Error,
            ObserverEvent::Executor(ExecutorEvent::Plan { .. }) => Level::Debug,
            _ => Level::Info,
        },
        MonitorPayload::Watched(Watched::Trace(trace)) => match trace {
            Trace::RuleFailed { .. } => Level::Error,
            Trace::Brick { ok: true, .. } | Trace::Path { ok: true, .. } => Level::Debug,
            Trace::Brick { why, .. } if why.as_deref() == Some("threw") => Level::Error,
            Trace::Brick { .. } | Trace::Path { .. } => Level::Info,
            Trace::Placed { .. } | Trace::Ball { .. } | Trace::Dug { .. } => Level::Debug,
            _ => Level::Info,
        },
        _ => Level::Info,
    }
}

/** `new Date(ms).toISOString()`; empty for a time no calendar holds, where JavaScript throws. */
fn iso(ms: i64) -> String {
    DateTime::from_timestamp_millis(ms).map(|time| time.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()).unwrap_or_default()
}

type ReadContext = Rc<dyn Fn() -> Option<Context>>;

thread_local! {
    /// The monitor a panic of this thread is told to: the hook of a process belongs to every
    /// thread, and a monitor to the one thread the companion runs on.
    static GUARDED: RefCell<Weak<Monitor>> = const { RefCell::new(Weak::new()) };
}
static HOOK: Once = Once::new();

/** What a panic carried: the message of a `panic!`, or nothing that can be read. */
fn panic_message(info: &std::panic::PanicHookInfo<'_>) -> String {
    let payload = info.payload();
    payload.downcast_ref::<&str>().map(|text| text.to_string()).or_else(|| payload.downcast_ref::<String>().cloned()).unwrap_or_else(|| "a panic that carries no message".to_string())
}

/**
 * Used behind `Rc` from several places (the companion, the bridge, the program): every method
 * takes `&self`, and nothing is borrowed while a callback of the caller runs.
 */
pub struct Monitor {
    journal: Option<Journal>,
    broadcast: Option<Broadcast>,
    now: Clock,
    watchdog: RefCell<Watchdog>,
    session: String,
    seq: Cell<u64>,
    context: RefCell<Option<ReadContext>>,
    sampler: RefCell<Option<JoinHandle<()>>>,
}

impl Monitor {
    pub fn new(options: MonitorOptions) -> Self {
        let now: Clock = options.now.unwrap_or_else(|| Rc::new(js::now));
        let session = format!("{}-{}", std::process::id(), now());
        Monitor {
            journal: options.path.map(|path| Journal::new(path, None)),
            broadcast: options.broadcast,
            now,
            watchdog: RefCell::new(Watchdog::default()),
            session,
            seq: Cell::new(0),
            context: RefCell::new(None),
            sampler: RefCell::new(None),
        }
    }

    /** Write a record, send it, and let the watchdog have a look. Never fails. */
    pub fn record(&self, payload: impl Into<MonitorPayload>) {
        self.write(payload.into(), true);
    }

    /** `with_context`: false when the bot cannot be looked at (a panic is under way). */
    fn write(&self, payload: MonitorPayload, with_context: bool) {
        let now = (self.now)();
        let level = level_of(&payload);
        let context = if with_context && matches!(level, Level::Warn | Level::Error) { self.read_context() } else { None };
        self.seq.set(self.seq.get() + 1);
        let record = MonitorRecord { payload, seq: self.seq.get(), t: iso(now), ms: now, level, session: self.session.clone(), context };
        if let Some(journal) = &self.journal {
            journal.append(&record);
        }
        if let Some(broadcast) = &self.broadcast {
            // A watcher gone is no reason to lose the record: it is in the journal.
            let _ = broadcast(&record);
        }
        if let MonitorPayload::Watched(watched) = &record.payload {
            let warnings = self.watchdog.borrow_mut().observe(watched, now);
            for warning in warnings {
                self.warn(warning.code, &warning.message);
            }
        }
    }

    /** What the companion reports (its `observe` option). */
    pub fn observe(&self, event: impl Into<ObserverEvent>) {
        self.record(event.into());
    }

    /** What the hands and bricks report (bricks' `traceTo`, heard through the body). */
    pub fn trace(&self, event: Trace) {
        self.record(event);
    }

    pub fn warn(&self, code: impl Into<MonitorWarningCode>, message: &str) {
        let code = code.into();
        eprintln!("[warn] {code}: {message}");
        self.record(MonitorPayload::Warning { code, message: message.to_string() });
    }

    /** `stack`: where the error comes from, when whoever caught it knows (the `stack` of a JavaScript error). */
    pub fn error(&self, code: ErrorCode, message: &str, stack: Option<&str>) {
        eprintln!("[error] {code}: {message}");
        self.record(MonitorPayload::Error { code, message: message.to_string(), stack: stack.filter(|stack| !stack.is_empty()).map(str::to_string) });
    }

    /** A new process begins: the line every reading of the journal starts from. */
    pub fn begin(&self, resumed: bool) {
        self.record(MonitorPayload::Session { pid: i64::from(std::process::id()), resumed, node: format!("companion-rs {}", env!("CARGO_PKG_VERSION")) });
    }

    /**
     * Keep `context` to attach to warnings and errors. `start_sampling` does it too: this is for
     * a caller that looks at the bot on a timer of its own, with `look`.
     */
    pub fn set_context(&self, context: impl Fn() -> Option<Context> + 'static) {
        *self.context.borrow_mut() = Some(Rc::new(context));
    }

    /**
     * One look at the bot, for the watchdog (stuck, hurt, drowning...): what the timer of
     * `start_sampling` does each time it fires. `lag` is how late the look came, in milliseconds.
     */
    pub fn look(&self, reading: Option<Sample>, lag: i64) {
        let Some(reading) = reading else { return };
        let sample = Sample { lag: Some(lag), ..reading };
        let warnings = self.watchdog.borrow_mut().sample(&sample);
        for warning in warnings {
            self.warn(warning.code, &warning.message);
        }
    }

    /**
     * Look at the bot every couple of seconds, for the watchdog (stuck, hurt, drowning...),
     * and keep `context` to attach to warnings and errors.
     *
     * The `setInterval(...).unref()` of the TypeScript is a task of the thread's `LocalSet`
     * here: this must be called from inside one (`tokio::task::spawn_local`), as the companion
     * always is. The task holds the monitor weakly and ends with it, with `dispose`, or with the
     * next call; like an unreferenced timer, it keeps nothing alive.
     */
    pub fn start_sampling(self: &Rc<Self>, read: impl Fn() -> Option<Sample> + 'static, context: impl Fn() -> Option<Context> + 'static, every_ms: Option<u64>) {
        self.set_context(context);
        let every = every_ms.unwrap_or(SAMPLE_MS);
        let monitor = Rc::downgrade(self);
        let sampler = tokio::task::spawn_local(async move {
            let mut expected = js::now() + every as i64;
            loop {
                tokio::time::sleep(Duration::from_millis(every)).await;
                let Some(monitor) = monitor.upgrade() else { break };
                // A timer that fires late says the process was busy with something that did not let go.
                let lag = (js::now() - expected).max(0);
                expected = js::now() + every as i64;
                monitor.look(read(), lag);
            }
        });
        if let Some(previous) = self.sampler.borrow_mut().replace(sampler) {
            previous.abort();
        }
    }

    /**
     * Record a crash before the process dies of it. What `uncaughtExceptionMonitor` is to Node, a
     * panic hook is to Rust: it only listens, the hook that was there before still runs and the
     * panic goes on as it would have, the record is written first. A process has one hook and
     * many threads: a panic is told to the monitor guarded on the thread it happens on, so only
     * the thread of the companion is covered, and the last monitor guarded there is the one told.
     *
     * The record of a panic carries no `context`: reading the bot while it is half way through
     * what panicked could panic again, and a panic inside the hook ends the process on the spot,
     * the record lost.
     *
     * Rust has no hook for the end of a process (`process.on('exit')`): whoever ends it calls
     * `exit` first.
     */
    pub fn guard_process(self: &Rc<Self>) {
        GUARDED.with(|guarded| *guarded.borrow_mut() = Rc::downgrade(self));
        HOOK.call_once(|| {
            let previous = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                let monitor = GUARDED.try_with(|guarded| guarded.try_borrow().ok().and_then(|guarded| guarded.upgrade())).ok().flatten();
                if let Some(monitor) = monitor {
                    let message = format!("panic: {}", panic_message(info));
                    let place = info.location().map(|location| format!("    at {location}")).unwrap_or_default();
                    let backtrace = Backtrace::capture();
                    let stack = if backtrace.status() == BacktraceStatus::Captured { format!("{place}\n{backtrace}") } else { place };
                    eprintln!("[error] {}: {message}", ErrorCode::Uncaught);
                    monitor.write(MonitorPayload::Error { code: ErrorCode::Uncaught, message, stack: Some(stack).filter(|stack| !stack.is_empty()) }, false);
                }
                previous(info);
            }));
        });
    }

    /** The process is about to end with this code: the `exit` record of the Node bot. To be called by whoever ends it. */
    pub fn exit(&self, code: i32) {
        self.record(MonitorPayload::Exit { code: i64::from(code) });
    }

    pub fn dispose(&self) {
        if let Some(sampler) = self.sampler.borrow_mut().take() {
            sampler.abort();
        }
    }

    fn read_context(&self) -> Option<Context> {
        let read = self.context.borrow().clone()?;
        read()
    }
}

impl Drop for Monitor {
    fn drop(&mut self) {
        self.dispose();
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use serde_json::Value;
    use vocab::ObtainTask;

    use super::super::trace::ActKind;
    use super::*;

    fn task() -> Task {
        ObtainTask { items: vec!["oak_log".to_string()], count: 4, trees: None, felled: None, stumps: None }.into()
    }

    fn at(x: i64) -> Position {
        Position { x, y: 64, z: 0 }
    }

    fn context() -> Option<Context> {
        Some(Context { at: Some(at(3)), health: Some(12.0), food: Some(18.0), air: Some(20.0), dimension: Some("overworld".to_string()), task: Some(task()), ..Context::default() })
    }

    fn refused() -> Trace {
        Trace::Refused { rule: "flood".to_string(), act: ActKind::Dig, at: "1,2,3".to_string(), holding: "nothing".to_string(), reason: "lava behind".to_string() }
    }

    #[tokio::test(flavor = "current_thread")]
    async fn journals_every_record_with_its_level_and_the_watchdog_warnings_with_where_the_bot_was() {
        tokio::task::LocalSet::new()
            .run_until(async {
                let dir = tempfile::tempdir().unwrap();
                let path = dir.path().join("events.jsonl");
                let sent: Rc<RefCell<Vec<MonitorRecord>>> = Rc::default();
                let heard = sent.clone();
                let monitor = Rc::new(Monitor::new(MonitorOptions {
                    path: Some(path.clone()),
                    broadcast: Some(Box::new(move |record| {
                        heard.borrow_mut().push(record.clone());
                        Ok(())
                    })),
                    now: Some(Rc::new(|| 1_000)),
                }));
                monitor.start_sampling(|| None, context, Some(60_000));
                monitor.begin(false);
                for _ in 0..3 {
                    monitor.trace(refused());
                }
                monitor.observe(ObserverEvent::LlmFailed { error: "ECONNREFUSED".to_string() });
                monitor.dispose();

                let written = fs::read_to_string(&path).unwrap();
                let lines: Vec<Value> = written.trim().split('\n').map(|line| serde_json::from_str(line).unwrap()).collect();
                assert_eq!(
                    lines.iter().map(|line| format!("{} {}", line["level"].as_str().unwrap(), line["type"].as_str().unwrap())).collect::<Vec<_>>(),
                    ["info session", "info refused", "info refused", "info refused", "warn warning", "error llm_failed"]
                );
                assert_eq!(lines[4]["context"]["at"], serde_json::json!({ "x": 3, "y": 64, "z": 0 }));
                assert_eq!(sent.borrow().len(), lines.len());
                assert_eq!(lines.iter().map(|line| line["seq"].as_u64().unwrap()).collect::<Vec<_>>(), [1, 2, 3, 4, 5, 6]);

                // Not in the TypeScript: a line is the object the Node bot writes, key for key, and is read back into its type.
                let pid = std::process::id();
                let lines: Vec<&str> = written.trim().split('\n').collect();
                assert_eq!(lines[1], format!(r#"{{"type":"refused","rule":"flood","act":"dig","at":"1,2,3","holding":"nothing","reason":"lava behind","seq":2,"t":"1970-01-01T00:00:01.000Z","ms":1000,"level":"info","session":"{pid}-1000"}}"#));
                assert_eq!(
                    lines[4],
                    format!(
                        r#"{{"type":"warning","code":"refusal_loop","message":"rule flood refused dig at 1,2,3 3 times (lava behind): whoever asks does not take no for an answer","seq":5,"t":"1970-01-01T00:00:01.000Z","ms":1000,"level":"warn","session":"{pid}-1000","context":{{"at":{{"x":3,"y":64,"z":0}},"health":12,"food":18,"air":20,"dimension":"overworld","task":{{"type":"obtain","items":["oak_log"],"count":4}}}}}}"#
                    )
                );
                let read: Vec<MonitorRecord> = lines.iter().map(|line| serde_json::from_str(line).unwrap()).collect();
                assert_eq!(read, *sent.borrow());
                assert_eq!(read[5].payload, ObserverEvent::LlmFailed { error: "ECONNREFUSED".to_string() }.into());
            })
            .await;
    }

    // The record that cannot be written as it is (an object that holds itself) has no like in
    // Rust: `journal::to_json` holds what is left of that case. The watcher that fails is here.
    #[test]
    fn survives_a_watcher_that_throws() {
        let monitor = Monitor::new(MonitorOptions { broadcast: Some(Box::new(|_| anyhow::bail!("socket gone"))), ..MonitorOptions::default() });
        monitor.observe(ObserverEvent::Said { text: "hi".to_string() });
        monitor.warn(MonitorWarningCode::Died, "fell");
    }

    // Not in the TypeScript, whose timer and process hooks have no test: the same, as they are here.
    #[tokio::test(flavor = "current_thread")]
    async fn looks_at_the_bot_on_its_timer_until_it_is_disposed_of() {
        tokio::task::LocalSet::new()
            .run_until(async {
                let sent: Rc<RefCell<Vec<MonitorRecord>>> = Rc::default();
                let heard = sent.clone();
                let monitor = Rc::new(Monitor::new(MonitorOptions {
                    broadcast: Some(Box::new(move |record| {
                        heard.borrow_mut().push(record.clone());
                        Ok(())
                    })),
                    ..MonitorOptions::default()
                }));
                let looks = Rc::new(Cell::new(0));
                let counted = looks.clone();
                let read = move || {
                    counted.set(counted.get() + 1);
                    Some(Sample { now: 0, at: at(0), health: 5.0, food: 20.0, air: 20.0, busy: false, carried: None, walking: None, lag: None })
                };
                monitor.start_sampling(read, context, Some(5));
                while looks.get() < 2 {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
                monitor.dispose();
                let seen = looks.get();
                tokio::time::sleep(Duration::from_millis(30)).await;
                assert_eq!(looks.get(), seen);
                // Low health is said once, with where the bot was.
                let sent = sent.borrow();
                assert_eq!(sent.len(), 1);
                assert_eq!(sent[0].payload, MonitorPayload::Warning { code: WarningCode::LowHealth.into(), message: "health 5/20 at 0,64,0".to_string() });
                assert_eq!(sent[0].context, context());
            })
            .await;
    }

    #[test]
    fn records_a_panic_of_its_thread_before_it_goes_on_and_the_exit_it_is_told_of() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("events.jsonl");
        let monitor = Rc::new(Monitor::new(MonitorOptions { path: Some(path.clone()), ..MonitorOptions::default() }));
        monitor.set_context(|| -> Option<Context> { panic!("the bot cannot be looked at while it panics") });
        monitor.guard_process();
        let caught = std::panic::catch_unwind(|| panic!("the planner lost its way"));
        assert!(caught.is_err());
        monitor.exit(101);
        let written = fs::read_to_string(&path).unwrap();
        let lines: Vec<MonitorRecord> = written.trim().split('\n').map(|line| serde_json::from_str(line).unwrap()).collect();
        assert_eq!(lines.len(), 2);
        let MonitorPayload::Error { code, message, stack } = &lines[0].payload else { panic!("an error record") };
        assert_eq!((*code, message.as_str(), lines[0].level), (ErrorCode::Uncaught, "panic: the planner lost its way", Level::Error));
        assert!(stack.as_deref().is_some_and(|stack| stack.contains("monitor.rs")));
        assert_eq!(lines[0].context, None);
        assert_eq!(lines[1].payload, MonitorPayload::Exit { code: 101 });
    }

    #[test]
    fn a_record_is_as_loud_as_what_it_says() {
        let brick = |ok: bool, why: Option<&str>| MonitorPayload::from(Trace::Brick { brick: "break".to_string(), target: "1,2,3".to_string(), ok, why: why.map(str::to_string), detail: None, took: 1 });
        assert_eq!(level_of(&brick(true, None)), Level::Debug);
        assert_eq!(level_of(&brick(false, Some("no_target"))), Level::Info);
        assert_eq!(level_of(&brick(false, Some("threw"))), Level::Error);
        assert_eq!(level_of(&Trace::Path { goal: "x".to_string(), ok: false, took: 1, error: None }.into()), Level::Info);
        assert_eq!(level_of(&Trace::Dug { block: "stone".to_string(), at: "1,2,3".to_string(), holding: "nothing".to_string() }.into()), Level::Debug);
        assert_eq!(level_of(&Trace::RuleFailed { rule: "flood".to_string(), act: ActKind::Dig, error: "boom".to_string() }.into()), Level::Error);
        assert_eq!(level_of(&ExecutorEvent::Plan { outline: "mine".to_string(), steps: 1 }.into()), Level::Debug);
        assert_eq!(level_of(&ExecutorEvent::QueueEmpty.into()), Level::Info);
        assert_eq!(level_of(&ObserverEvent::WikiFailed { error: "timeout".to_string() }.into()), Level::Warn);
        assert_eq!(level_of(&MonitorPayload::Restart { reason: "reload".to_string() }), Level::Info);
        assert_eq!(level_of(&MonitorPayload::Error { code: ErrorCode::Killed, message: String::new(), stack: None }), Level::Error);
    }
}
