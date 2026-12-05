// What looks wrong, worked out from what the bot reports and from where it stands. The
// watchdog acts on nothing: it turns a stream of events and samples into warnings, for
// whoever reads the journal or watches the bot live (scripts/ask.ts). A warning is a
// suspicion, not a verdict: the engine has its own patience and decides for itself.
//
// Pure: time comes in with each call, so the tests drive it with made-up clocks.
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use vocab::{ExecutorEvent, Position, TaskBlockReason, TaskReport};

use super::trace::Trace;
use crate::js;
use crate::observer::ObserverEvent;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WarningCode {
    /** A task is running and nothing has changed for a while: not a step, not a block, not a stride. */
    Stuck,
    /** A task is running, the body travels with no walk under way, and no gesture is heard of: something carries it that nobody asked for. */
    Adrift,
    /** One walk has been going on for long with nothing else heard: a swim across a lake, two blocks a second. Nothing wrong, but worth a word. */
    LongWalk,
    /** The bot moves and acts, but what the task wants has not come any closer for a long time. */
    NoProgress,
    /** The same brick on the same target, or the same walk, failing again and again. */
    FailingLoop,
    /** A rule of caution refusing the same act again and again: someone keeps asking for it. */
    RefusalLoop,
    /** The plan keeps changing with nothing gained in between: the planner hesitates between ways. */
    PlanChurn,
    Hurt,
    LowHealth,
    Starving,
    Drowning,
    /** Validated, dry-run, accepted, and then blocked for a reason the dry run should have seen. */
    BrokenPromise,
    /** The LLM answered twice in a row with a turn the validator refused. */
    RejectedTwice,
    /**
     * The process did nothing else for a while: some code ran without letting go. The game drops
     * a client that does not answer its keep-alive for long, which looks like a lost connection.
     */
    Blocked,
}

impl WarningCode {
    pub const fn as_str(self) -> &'static str {
        match self {
            WarningCode::Stuck => "stuck",
            WarningCode::Adrift => "adrift",
            WarningCode::LongWalk => "long_walk",
            WarningCode::NoProgress => "no_progress",
            WarningCode::FailingLoop => "failing_loop",
            WarningCode::RefusalLoop => "refusal_loop",
            WarningCode::PlanChurn => "plan_churn",
            WarningCode::Hurt => "hurt",
            WarningCode::LowHealth => "low_health",
            WarningCode::Starving => "starving",
            WarningCode::Drowning => "drowning",
            WarningCode::BrokenPromise => "broken_promise",
            WarningCode::RejectedTwice => "rejected_twice",
            WarningCode::Blocked => "blocked",
        }
    }
}

impl std::fmt::Display for WarningCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Warning {
    pub code: WarningCode,
    pub message: String,
}

/** What the monitor reads off the bot every couple of seconds. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub now: i64,
    pub at: Position,
    pub health: f64,
    pub food: f64,
    /** Breath left, out of 20. */
    pub air: f64,
    /** A task is in the queue. */
    pub busy: bool,
    /** How many items are in the bags: more of them is something gained, however long the gesture that brings them in. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub carried: Option<i64>,
    /** True while the path-finder is after a goal: a long walk is silent until it ends, and is no drift. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub walking: Option<bool>,
    /** How late this sample came, beyond its interval: time the process spent unable to do anything else. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lag: Option<i64>,
}

/** `ObserverEvent | Trace`: what the watchdog is shown. */
// An event is made once and handed on by reference: the union stays flat, to be matched as it is written.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Watched {
    Trace(Trace),
    Observer(ObserverEvent),
}

impl From<Trace> for Watched {
    fn from(trace: Trace) -> Self {
        Watched::Trace(trace)
    }
}

impl From<ObserverEvent> for Watched {
    fn from(event: ObserverEvent) -> Self {
        Watched::Observer(event)
    }
}

impl From<ExecutorEvent> for Watched {
    fn from(event: ExecutorEvent) -> Self {
        Watched::Observer(ObserverEvent::Executor(event))
    }
}

impl Watched {
    /** The `type` of what is watched, as it is written. */
    pub fn kind(&self) -> &'static str {
        match self {
            Watched::Trace(trace) => trace.kind(),
            Watched::Observer(event) => event.kind(),
        }
    }
}

/** A `Partial<Limits>` of the TypeScript is `Limits { stuck_ms: 5_000, ..LIMITS }`. */
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Limits {
    pub stuck_ms: i64,
    /** Moving less than this from where it was is not moving. */
    pub stuck_distance: f64,
    pub no_progress_ms: i64,
    /** This long without a word from any gesture, and this far from where the last one was heard: adrift. */
    pub adrift_ms: i64,
    pub adrift_distance: f64,
    /** A walk this long without a word is said, and again every time that much has passed. */
    pub long_walk_ms: i64,
    pub loop_count: usize,
    pub loop_window_ms: i64,
    pub refusal_count: usize,
    pub refusal_window_ms: i64,
    pub churn_plans: i64,
    /** Dug in, waiting for monsters to go: standing still is the point. */
    pub shelter_grace_ms: i64,
    pub hurt_drop: f64,
    pub hurt_every_ms: i64,
    pub low_health: f64,
    pub healthy_again: f64,
    pub starving: f64,
    pub fed_again: f64,
    pub drowning: f64,
    /** The game times a client out after about 15 s without an answer: well before that is worth a word. */
    pub blocked_ms: i64,
}

pub const LIMITS: Limits = Limits {
    stuck_ms: 90_000,
    stuck_distance: 2.0,
    no_progress_ms: 5 * 60_000,
    adrift_ms: 60_000,
    adrift_distance: 24.0,
    long_walk_ms: 60_000,
    loop_count: 3,
    loop_window_ms: 60_000,
    refusal_count: 3,
    refusal_window_ms: 15_000,
    churn_plans: 8,
    shelter_grace_ms: 2 * 60_000,
    hurt_drop: 6.0,
    hurt_every_ms: 30_000,
    low_health: 6.0,
    healthy_again: 12.0,
    starving: 6.0,
    fed_again: 10.0,
    drowning: 6.0,
    blocked_ms: 3_000,
};

impl Default for Limits {
    fn default() -> Self {
        LIMITS
    }
}

/** What the dry run of validate.rs is meant to rule out: when a task ends on one of these, the promise was broken. */
const PROMISED: &[TaskBlockReason] = &[
    TaskBlockReason::StepFailed,
    TaskBlockReason::Unreachable,
    TaskBlockReason::MissingBlocks,
    TaskBlockReason::Unsafe,
    TaskBlockReason::Hazard,
    TaskBlockReason::Unsupported,
    TaskBlockReason::UnknownItem,
    TaskBlockReason::TooBig,
    TaskBlockReason::UnknownPlace,
];

/** Bricks whose success changes the world or the bags: the bot is doing something. */
const WORKING_BRICKS: &[&str] = &["break", "place", "use_on_block", "activate", "attack", "use_on_entity", "transform", "move_items", "toss", "pick_up", "write"];
/** Bricks whose failure says little on its own: walks are counted by the path-finder, a wait times out by design. */
const UNCOUNTED_FAILURES: &[&str] = &["go_to", "wait"];

/** `warned_at` is `None` until the first warning: the `-Infinity` of the TypeScript. */
#[derive(Default)]
struct Repeats {
    times: Vec<i64>,
    warned_at: Option<i64>,
}

/** How much closer to where it is heading counts as getting somewhere. */
const HEADING_GAIN: f64 = 20.0;

/** `Math.hypot`. */
fn hypot(parts: &[f64]) -> f64 {
    parts.iter().map(|part| part * part).sum::<f64>().sqrt()
}

fn far(a: Position, b: Position) -> f64 {
    hypot(&[(a.x - b.x) as f64, (a.y - b.y) as f64, (a.z - b.z) as f64])
}

fn place(at: Position) -> String {
    format!("{},{},{}", at.x, at.y, at.z)
}

/** `Math.round`: a half goes up. */
fn round(value: f64) -> f64 {
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

/** Milliseconds as seconds, written as JavaScript writes a number. */
fn seconds(ms: i64) -> f64 {
    ms as f64 / 1000.0
}

/**
 * `value.toFixed(digits)`. Rust rounds a half to the even digit and JavaScript to the larger
 * one ("8.25" is "8.3" there): the decimals of the number are written out and rounded by hand.
 */
pub(crate) fn to_fixed(value: f64, digits: usize) -> String {
    if value.is_nan() {
        return "NaN".to_string();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity" } else { "-Infinity" }.to_string();
    }
    // Far more decimals than a half can hide behind: what is left of them says which way to round.
    const SPARE: usize = 30;
    let exact = format!("{:.*}", digits + SPARE, value.abs());
    let (kept, rest) = exact.split_at(exact.len() - SPARE);
    let mut figures: Vec<u8> = kept.bytes().collect();
    if rest.as_bytes()[0] >= b'5' {
        let mut carried = true;
        for figure in figures.iter_mut().rev().filter(|figure| figure.is_ascii_digit()) {
            if *figure == b'9' {
                *figure = b'0';
            } else {
                *figure += 1;
                carried = false;
                break;
            }
        }
        if carried {
            figures.insert(0, b'1');
        }
    }
    let mut written = String::from_utf8(figures).unwrap_or_default();
    if written.ends_with('.') {
        written.pop();
    }
    if value < 0.0 {
        written.insert(0, '-');
    }
    written
}

/** Where a far search announced it is walking to, and how far it was the last time it came closer. */
struct Heading {
    x: i64,
    z: i64,
    left: f64,
}

/** How long since `then`; never, for what has not happened yet. */
fn since(now: i64, then: Option<i64>) -> Option<i64> {
    then.map(|then| now - then)
}

pub struct Watchdog {
    limits: Limits,
    busy: bool,
    anchor: Option<Position>,
    last_advance: i64,
    last_progress: i64,
    /** Where a far search announced it is walking to, and how far it was the last time it came closer: a walk is progress while it shortens. */
    heading: Option<Heading>,
    carried: Option<i64>,
    stuck_warned: bool,
    no_progress_warned: bool,
    last_heard: i64,
    heard_at: Option<Position>,
    adrift_warned: bool,
    /** Where the walk under way was first seen, and how many times it was already said to be long. */
    walk_from: Option<Position>,
    walk_said: f64,
    sheltered_at: Option<i64>,
    plans_since_gain: i64,
    churn_warned: bool,
    failures: IndexMap<String, Repeats>,
    refusals: IndexMap<String, Repeats>,
    awaiting_verdict: bool,
    rejections: i64,
    last_health: Option<f64>,
    last_hurt: Option<i64>,
    low_health: bool,
    starving: bool,
    drowning: bool,
}

impl Default for Watchdog {
    fn default() -> Self {
        Watchdog::new(LIMITS)
    }
}

impl Watchdog {
    pub fn new(limits: Limits) -> Self {
        Watchdog {
            limits,
            busy: false,
            anchor: None,
            last_advance: 0,
            last_progress: 0,
            heading: None,
            carried: None,
            stuck_warned: false,
            no_progress_warned: false,
            last_heard: 0,
            heard_at: None,
            adrift_warned: false,
            walk_from: None,
            walk_said: 0.0,
            sheltered_at: None,
            plans_since_gain: 0,
            churn_warned: false,
            failures: IndexMap::new(),
            refusals: IndexMap::new(),
            awaiting_verdict: false,
            rejections: 0,
            last_health: None,
            last_hurt: None,
            low_health: false,
            starving: false,
            drowning: false,
        }
    }

    pub fn observe(&mut self, event: &Watched, now: i64) -> Vec<Warning> {
        let mut warnings: Vec<Warning> = Vec::new();
        let mut warn = |code: WarningCode, message: String| warnings.push(Warning { code, message });
        self.last_heard = now;
        self.heard_at = None;
        self.walk_from = None;
        self.walk_said = 0.0;
        self.adrift_warned = false;
        // A turn the validator did not refuse right after: accepted.
        if self.awaiting_verdict && !matches!(event, Watched::Observer(ObserverEvent::Rejected { .. })) {
            self.awaiting_verdict = false;
            self.rejections = 0;
        }
        match event {
            Watched::Observer(ObserverEvent::Executor(event)) => match event {
                ExecutorEvent::TaskStarted { .. } => {
                    self.heading = None;
                    self.restart(now);
                }
                ExecutorEvent::TaskFinished { report, .. } => {
                    self.gained(now);
                    if let TaskReport::Blocked { task, reason, subject, detail } = report {
                        if PROMISED.contains(reason) {
                            let task = serde_json::to_string(task).unwrap_or_default();
                            let detail = if detail.is_empty() { String::new() } else { format!(" — {detail}") };
                            warn(WarningCode::BrokenPromise, format!("accepted, then blocked ({reason}, {subject}): {task}{detail}"));
                        }
                    }
                }
                ExecutorEvent::StepStarted { .. } => self.advanced(now),
                ExecutorEvent::Heading { x, z, away, .. } => self.heading = Some(Heading { x: *x, z: *z, left: *away as f64 }),
                ExecutorEvent::Progress { .. } | ExecutorEvent::Building { .. } | ExecutorEvent::Digging { .. } | ExecutorEvent::Lighting { .. } | ExecutorEvent::Filling { .. } => self.gained(now),
                ExecutorEvent::Sheltering { .. } => {
                    self.sheltered_at = Some(now);
                    self.advanced(now);
                }
                ExecutorEvent::Plan { outline, .. } => {
                    self.plans_since_gain += 1;
                    if self.plans_since_gain >= self.limits.churn_plans && !self.churn_warned {
                        self.churn_warned = true;
                        warn(WarningCode::PlanChurn, format!("{} different plans with nothing gained; the latest: {}", self.plans_since_gain, js::slice(outline, 0, Some(300))));
                    }
                }
                _ => {}
            },
            Watched::Observer(ObserverEvent::Turn { .. }) => self.awaiting_verdict = true,
            Watched::Observer(ObserverEvent::Rejected { errors }) => {
                self.awaiting_verdict = false;
                self.rejections += 1;
                if self.rejections >= 2 {
                    self.rejections = 0;
                    warn(WarningCode::RejectedTwice, format!("the LLM was refused twice in a row: {}", errors.join(" ")));
                }
            }
            Watched::Trace(Trace::Brick { brick, target, ok, why, detail, .. }) => {
                let key = format!("{brick} {target}");
                if *ok {
                    self.failures.shift_remove(&key);
                    if WORKING_BRICKS.contains(&brick.as_str()) {
                        self.advanced(now);
                    }
                } else if !UNCOUNTED_FAILURES.contains(&brick.as_str()) {
                    if let Some(times) = repeated(&mut self.failures, key, now, self.limits.loop_count, self.limits.loop_window_ms) {
                        // A failure that gives no reason reads "undefined" in the TypeScript, and here.
                        let why = why.as_deref().unwrap_or("undefined");
                        let detail = detail.as_deref().filter(|detail| !detail.is_empty()).map(|detail| format!(": {detail}")).unwrap_or_default();
                        warn(WarningCode::FailingLoop, format!("{brick} {target} failed {times} times within {} s ({why}{detail})", seconds(self.limits.loop_window_ms)));
                    }
                }
            }
            Watched::Trace(Trace::Path { goal, ok, error, .. }) => {
                let key = format!("path {goal}");
                if *ok {
                    self.failures.shift_remove(&key);
                } else if let Some(times) = repeated(&mut self.failures, key, now, self.limits.loop_count, self.limits.loop_window_ms) {
                    warn(WarningCode::FailingLoop, format!("no path to {goal}, {times} times within {} s ({})", seconds(self.limits.loop_window_ms), error.as_deref().unwrap_or("no reason given")));
                }
            }
            Watched::Trace(Trace::Refused { rule, act, at, reason, .. }) => {
                if let Some(times) = repeated(&mut self.refusals, format!("{rule} {act} {at}"), now, self.limits.refusal_count, self.limits.refusal_window_ms) {
                    let at = if at.is_empty() { "?" } else { at };
                    warn(WarningCode::RefusalLoop, format!("rule {rule} refused {act} at {at} {times} times ({reason}): whoever asks does not take no for an answer"));
                }
            }
            _ => {}
        }
        warnings
    }

    pub fn sample(&mut self, sample: &Sample) -> Vec<Warning> {
        let mut warnings: Vec<Warning> = Vec::new();
        let mut warn = |code: WarningCode, message: String| warnings.push(Warning { code, message });
        let now = sample.now;
        let walking = sample.walking.unwrap_or(false);
        let lag = sample.lag.unwrap_or(0);
        if lag >= self.limits.blocked_ms {
            warn(WarningCode::Blocked, format!("the process was held up for {} s", to_fixed(seconds(lag), 1)));
        }
        if sample.busy && !self.busy {
            self.restart(now);
        }
        self.busy = sample.busy;

        if self.anchor.is_none_or(|anchor| far(anchor, sample.at) >= self.limits.stuck_distance) {
            self.anchor = Some(sample.at);
            self.advanced(now);
        }
        // A long gesture (a big tree felled log by log) reports nothing until it ends: what comes into the bags says it is getting somewhere.
        if let Some(carried) = sample.carried {
            if self.carried.is_some_and(|before| carried > before) {
                self.gained(now);
            }
            self.carried = Some(carried);
        }
        if self.busy {
            // The goal is known, so a walk to it says how far it has come: every stretch gained counts, however long the walk.
            let gained = self.heading.as_mut().is_some_and(|heading| {
                let left = hypot(&[(heading.x - sample.at.x) as f64, (heading.z - sample.at.z) as f64]);
                let closer = heading.left - left >= HEADING_GAIN;
                if closer {
                    heading.left = left;
                }
                closer
            });
            if gained {
                self.gained(now);
            }
        }
        if self.busy {
            // Where it stood when the last gesture was heard: the first sample after it.
            if walking {
                self.heard_at = Some(sample.at);
            }
            let heard_at = *self.heard_at.get_or_insert(sample.at);
            // A walk says nothing until it ends: how far it has come, every minute it lasts.
            if !walking {
                self.walk_from = None;
            } else {
                let walk_from = *self.walk_from.get_or_insert(sample.at);
                let minutes = ((now - self.last_heard) as f64 / self.limits.long_walk_ms as f64).floor();
                if minutes > self.walk_said {
                    self.walk_said = minutes;
                    let covered = far(walk_from, sample.at);
                    let lasted = seconds(now - self.last_heard);
                    warn(WarningCode::LongWalk, format!("one walk for {} s now, {} blocks covered ({} a second), at {}", round(lasted), round(covered), to_fixed(covered / lasted, 1), place(sample.at)));
                }
            }
            if !self.adrift_warned && !walking && now - self.last_heard >= self.limits.adrift_ms && far(heard_at, sample.at) >= self.limits.adrift_distance {
                self.adrift_warned = true;
                warn(WarningCode::Adrift, format!("{} blocks travelled in {} s with no gesture heard of, now at {}", round(far(heard_at, sample.at)), round(seconds(now - self.last_heard)), place(sample.at)));
            }
            let sheltering = since(now, self.sheltered_at).is_some_and(|elapsed| elapsed < self.limits.shelter_grace_ms);
            if !sheltering && !self.stuck_warned && now - self.last_advance >= self.limits.stuck_ms {
                self.stuck_warned = true;
                warn(WarningCode::Stuck, format!("nothing done and no stride taken for {} s, at {}", round(seconds(now - self.last_advance)), place(sample.at)));
            }
            if !self.no_progress_warned && now - self.last_progress >= self.limits.no_progress_ms {
                self.no_progress_warned = true;
                warn(WarningCode::NoProgress, format!("the task has not come any closer for {} min (now at {})", round((now - self.last_progress) as f64 / 60_000.0), place(sample.at)));
            }
        }

        // The body: one warning when a threshold is crossed, again only once it has recovered.
        if let Some(before) = self.last_health {
            if before - sample.health >= self.limits.hurt_drop && since(now, self.last_hurt).is_none_or(|elapsed| elapsed >= self.limits.hurt_every_ms) {
                self.last_hurt = Some(now);
                warn(WarningCode::Hurt, format!("lost {} health in one sample ({}/20) at {}", before - sample.health, sample.health, place(sample.at)));
            }
        }
        self.last_health = Some(sample.health);
        if !self.low_health && sample.health <= self.limits.low_health {
            self.low_health = true;
            warn(WarningCode::LowHealth, format!("health {}/20 at {}", sample.health, place(sample.at)));
        } else if sample.health >= self.limits.healthy_again {
            self.low_health = false;
        }
        if !self.starving && sample.food <= self.limits.starving {
            self.starving = true;
            warn(WarningCode::Starving, format!("food {}/20", sample.food));
        } else if sample.food >= self.limits.fed_again {
            self.starving = false;
        }
        if !self.drowning && sample.air <= self.limits.drowning {
            self.drowning = true;
            warn(WarningCode::Drowning, format!("breath {}/20 at {}", sample.air, place(sample.at)));
        } else if sample.air >= 20.0 {
            self.drowning = false;
        }
        warnings
    }

    /** A new task, or one picked up after a pause: the clocks start again. */
    fn restart(&mut self, now: i64) {
        self.gained(now);
        self.no_progress_warned = false;
    }

    /** Something was done: not stuck, though not necessarily any closer. */
    fn advanced(&mut self, now: i64) {
        self.last_advance = now;
        self.stuck_warned = false;
    }

    /** What the task wants came closer. */
    fn gained(&mut self, now: i64) {
        self.advanced(now);
        self.last_progress = now;
        self.no_progress_warned = false;
        self.plans_since_gain = 0;
        self.churn_warned = false;
    }
}

/** Count one more of the same thing; the count to report when it calls for a warning, else null. */
fn repeated(counts: &mut IndexMap<String, Repeats>, key: String, now: i64, count: usize, window_ms: i64) -> Option<usize> {
    let entry = counts.entry(key).or_default();
    entry.times.retain(|time| now - time < window_ms);
    entry.times.push(now);
    let times = entry.times.len();
    let warned = if times < count || since(now, entry.warned_at).is_some_and(|elapsed| elapsed < window_ms) {
        None
    } else {
        entry.warned_at = Some(now);
        Some(times)
    };
    // Old keys are dropped now and then, so a long session does not keep every target it ever missed.
    if counts.len() > 200 {
        counts.retain(|_, value| !value.times.iter().all(|time| now - time >= window_ms));
    }
    warned
}

#[cfg(test)]
mod tests {
    use tasks::schema::{Queue, Stance, Turn};
    use vocab::{HeadingSource, ObtainTask, Task};

    use super::*;
    use crate::observer::TurnTrigger;

    fn task() -> Task {
        ObtainTask { items: vec!["oak_log".to_string()], count: 4, trees: None, felled: None, stumps: None }.into()
    }

    fn at(x: i64) -> Position {
        Position { x, y: 64, z: 0 }
    }

    fn sample(now: i64, x: i64) -> Sample {
        Sample { now, at: at(x), health: 20.0, food: 20.0, air: 20.0, busy: true, carried: None, walking: None, lag: None }
    }

    fn codes(warnings: Vec<Warning>) -> Vec<&'static str> {
        warnings.into_iter().map(|warning| warning.code.as_str()).collect()
    }

    fn started() -> Watched {
        ExecutorEvent::TaskStarted { task: task() }.into()
    }

    fn none() -> Vec<&'static str> {
        Vec::new()
    }

    #[test]
    fn warns_once_when_a_task_stands_still_and_again_only_after_it_moved() {
        let mut dog = Watchdog::default();
        dog.observe(&started(), 0);
        assert_eq!(codes(dog.sample(&sample(0, 0))), none());
        assert_eq!(codes(dog.sample(&sample(60_000, 0))), none());
        assert_eq!(codes(dog.sample(&sample(91_000, 0))), ["stuck"]);
        assert_eq!(codes(dog.sample(&sample(120_000, 0))), none());
        // A stride resets it.
        dog.sample(&sample(121_000, 5));
        assert_eq!(codes(dog.sample(&sample(215_000, 5))), ["stuck"]);
    }

    #[test]
    fn warns_when_the_body_travels_with_no_walk_under_way_and_no_gesture_heard_of_not_during_a_long_walk() {
        let mut dog = Watchdog::default();
        dog.observe(&started(), 0);
        dog.sample(&sample(1_000, 0));
        assert_eq!(codes(dog.sample(&sample(30_000, 20))), none());
        assert_eq!(codes(dog.sample(&sample(62_000, 40))), ["adrift"]);
        assert_eq!(codes(dog.sample(&sample(70_000, 50))), none());
        let mut walker = Watchdog::default();
        walker.observe(&started(), 0);
        let walking = |now: i64, x: i64| Sample { walking: Some(true), ..sample(now, x) };
        walker.sample(&walking(1_000, 0));
        // No drift, and yet a minute of walk with nothing said: how far it has come is said, once a minute.
        assert_eq!(walker.sample(&walking(62_000, 40)).into_iter().map(|warning| warning.message).collect::<Vec<_>>(), ["one walk for 62 s now, 40 blocks covered (0.6 a second), at 40,64,0"]);
        assert_eq!(codes(walker.sample(&walking(90_000, 50))), none());
        assert_eq!(codes(walker.sample(&walking(121_000, 70))), ["long_walk"]);
    }

    #[test]
    fn does_not_call_a_bot_stuck_while_it_puts_blocks_down_nor_when_it_has_no_task() {
        let mut dog = Watchdog::default();
        dog.observe(&started(), 0);
        dog.sample(&sample(0, 0));
        for t in (10_000..200_000).step_by(10_000) {
            dog.observe(&Trace::Brick { brick: "place".to_string(), target: "cobblestone 1,64,0".to_string(), ok: true, why: None, detail: None, took: 100 }.into(), t);
            dog.observe(&ExecutorEvent::Building { remaining: 10 }.into(), t);
            assert_eq!(codes(dog.sample(&sample(t, 0))), none());
        }
        let mut idle = Watchdog::default();
        idle.sample(&Sample { busy: false, ..sample(0, 0) });
        assert_eq!(codes(idle.sample(&Sample { busy: false, ..sample(500_000, 0) })), none());
    }

    #[test]
    fn leaves_a_bot_dug_in_against_monsters_alone() {
        let mut dog = Watchdog::default();
        dog.observe(&started(), 0);
        dog.sample(&sample(0, 0));
        dog.observe(&ExecutorEvent::Sheltering { why: "three zombies".to_string() }.into(), 30_000);
        assert_eq!(codes(dog.sample(&sample(125_000, 0))), none());
    }

    #[test]
    fn warns_when_a_busy_bot_moves_around_for_minutes_without_getting_any_closer() {
        let mut dog = Watchdog::default();
        dog.observe(&started(), 0);
        let mut warned = Vec::new();
        for t in (0..=310_000).step_by(10_000) {
            warned.extend(codes(dog.sample(&Sample { walking: Some(true), ..sample(t, t / 1000) })));
        }
        // One walk all along: said to be long every minute, and to lead nowhere after five.
        assert_eq!(warned, ["long_walk", "long_walk", "long_walk", "long_walk", "long_walk", "no_progress"]);
    }

    #[test]
    fn does_not_call_a_long_walk_to_a_known_place_no_progress_while_it_comes_closer_to_it() {
        let heading = || Watched::from(ExecutorEvent::Heading { what: "jungle".to_string(), x: 1000, z: 0, away: 1000, way: "east".to_string(), source: HeadingSource::Seed });
        let mut dog = Watchdog::default();
        dog.observe(&started(), 0);
        dog.observe(&heading(), 0);
        let mut warned = Vec::new();
        for t in (0..=400_000).step_by(10_000) {
            warned.extend(codes(dog.sample(&Sample { walking: Some(true), ..sample(t, t / 1000) })));
        }
        assert!(!warned.contains(&"no_progress"));
        // And one that goes round in circles is still caught.
        let mut lost = Watchdog::default();
        lost.observe(&started(), 0);
        lost.observe(&heading(), 0);
        warned = Vec::new();
        for t in (0..=400_000).step_by(10_000) {
            warned.extend(codes(lost.sample(&Sample { walking: Some(true), ..sample(t, 0) })));
        }
        assert!(warned.contains(&"no_progress"));
    }

    #[test]
    fn does_not_call_it_no_progress_while_the_bags_fill_up_however_long_the_gesture() {
        let mut dog = Watchdog::default();
        dog.observe(&started(), 0);
        let mut warned = Vec::new();
        for t in (0..=400_000).step_by(10_000) {
            warned.extend(codes(dog.sample(&Sample { carried: Some(t / 10_000), ..sample(t, (t / 10_000) % 3) })));
        }
        assert_eq!(warned.into_iter().filter(|code| *code == "no_progress").collect::<Vec<_>>(), none());
    }

    #[test]
    fn warns_on_the_same_brick_failing_on_the_same_target_not_on_different_targets() {
        let mut dog = Watchdog::default();
        let mut fail = |target: &str, t: i64| {
            codes(dog.observe(&Trace::Brick { brick: "break".to_string(), target: target.to_string(), ok: false, why: Some("out_of_reach".to_string()), detail: Some(String::new()), took: 5 }.into(), t))
        };
        assert_eq!([fail("1,2,3", 0), fail("1,2,3", 1000)].concat(), none());
        assert_eq!(fail("1,2,3", 2000), ["failing_loop"]);
        // Once per window.
        assert_eq!(fail("1,2,3", 3000), none());
        assert_eq!([fail("4,5,6", 0), fail("7,8,9", 0), fail("9,9,9", 0)].concat(), none());
        // Failed walks are counted from the path-finder, not from the brick.
        let walk: Watched = Trace::Brick { brick: "go_to".to_string(), target: "cell=1,2,3".to_string(), ok: false, why: Some("no_way".to_string()), detail: None, took: 5 }.into();
        assert_eq!(codes([0, 1, 2].into_iter().flat_map(|t| dog.observe(&walk, t)).collect()), none());
        let path: Watched = Trace::Path { goal: "GoalNear 1,2,3".to_string(), ok: false, took: 5, error: Some("No path".to_string()) }.into();
        assert_eq!(codes([0, 1, 2].into_iter().flat_map(|t| dog.observe(&path, t)).collect()), ["failing_loop"]);
    }

    #[test]
    fn warns_when_a_rule_keeps_refusing_the_same_act() {
        let mut dog = Watchdog::default();
        let refused: Watched =
            Trace::Refused { rule: "footing".to_string(), act: super::super::trace::ActKind::Dig, at: "1,63,0".to_string(), holding: "stone_pickaxe".to_string(), reason: "I am standing on that stone".to_string() }.into();
        assert_eq!(codes([0, 1000, 2000].into_iter().flat_map(|t| dog.observe(&refused, t)).collect()), ["refusal_loop"]);
    }

    #[test]
    fn warns_when_the_plan_keeps_changing_with_nothing_gained() {
        let mut dog = Watchdog::default();
        dog.observe(&started(), 0);
        let plans: Vec<&str> = (0..8).flat_map(|i| codes(dog.observe(&ExecutorEvent::Plan { outline: format!("plan {}", i % 2), steps: 3 }.into(), i))).collect();
        assert_eq!(plans, ["plan_churn"]);
        dog.observe(&ExecutorEvent::Progress { item: "oak_log".to_string(), have: 1 }.into(), 10);
        assert_eq!(codes(dog.observe(&ExecutorEvent::Plan { outline: "again".to_string(), steps: 3 }.into(), 11)), none());
    }

    #[test]
    fn calls_a_block_the_dry_run_should_have_foreseen_a_broken_promise_not_something_still_growing() {
        let mut dog = Watchdog::default();
        let mut blocked = |reason: TaskBlockReason| {
            let report = TaskReport::Blocked { task: task(), reason, subject: "oak_log".to_string(), detail: String::new() };
            dog.observe(&ExecutorEvent::TaskFinished { report, dropped: vec![] }.into(), 0)
        };
        let broken = blocked(TaskBlockReason::StepFailed);
        // What the TypeScript writes for the same report.
        assert_eq!(broken[0].message, r#"accepted, then blocked (step_failed, oak_log): {"type":"obtain","items":["oak_log"],"count":4}"#);
        assert_eq!(codes(broken), ["broken_promise"]);
        assert_eq!(codes(blocked(TaskBlockReason::NotReady)), none());
    }

    #[test]
    fn warns_when_the_llm_is_refused_twice_in_a_row_not_when_a_retry_is_accepted() {
        let mut dog = Watchdog::default();
        let turn: Watched = ObserverEvent::Turn { trigger: TurnTrigger::Player, turn: Turn { queue: Queue::Keep, tasks: vec![], stance: Stance::Keep, remember: vec![], reply: String::new() }, took: 0 }.into();
        let rejected: Watched = ObserverEvent::Rejected { errors: vec!["no such item".to_string()] }.into();
        let said: Watched = ObserverEvent::Said { text: "ok".to_string() }.into();
        assert_eq!(codes([dog.observe(&turn, 0), dog.observe(&rejected, 0), dog.observe(&turn, 1), dog.observe(&said, 2)].concat()), none());
        assert_eq!(codes([dog.observe(&turn, 3), dog.observe(&rejected, 3), dog.observe(&turn, 4), dog.observe(&rejected, 4)].concat()), ["rejected_twice"]);
    }

    #[test]
    fn warns_about_the_body_once_per_crossing() {
        let mut dog = Watchdog::default();
        let idle = |now: i64, health: f64, food: f64, air: f64| Sample { busy: false, health, food, air, ..sample(now, 0) };
        assert_eq!(codes(dog.sample(&idle(0, 20.0, 20.0, 20.0))), none());
        assert_eq!(codes(dog.sample(&idle(2000, 13.0, 20.0, 20.0))), ["hurt"]);
        assert_eq!(codes(dog.sample(&idle(4000, 5.0, 4.0, 3.0))), ["low_health", "starving", "drowning"]);
        assert_eq!(codes(dog.sample(&idle(6000, 5.0, 4.0, 3.0))), none());
    }

    // 'watchdog, the process itself'
    #[test]
    fn says_when_the_process_was_held_up_for_seconds_the_game_would_soon_drop_the_bot_for_it() {
        let mut dog = Watchdog::default();
        let idle = |now: i64, lag: i64| Sample { busy: false, lag: Some(lag), ..sample(now, 0) };
        assert_eq!(dog.sample(&idle(0, 50)), vec![]);
        assert_eq!(codes(dog.sample(&idle(2000, 8000))), ["blocked"]);
    }

    // Not in the TypeScript: what its messages read like, checked against node on watchdog.ts,
    // where Rust and JavaScript would not write a number the same way by themselves.
    #[test]
    fn the_numbers_of_a_message_are_written_as_javascript_writes_them() {
        assert_eq!(to_fixed(8.25, 1), "8.3");
        assert_eq!(to_fixed(8.35, 1), "8.3");
        assert_eq!(to_fixed(0.645_161_290_322_580_6, 1), "0.6");
        assert_eq!(to_fixed(9.96, 1), "10.0");
        assert_eq!(to_fixed(0.995, 2), "0.99");
        assert_eq!(to_fixed(0.125, 2), "0.13");
        assert_eq!(to_fixed(2.5, 0), "3");
        assert_eq!(to_fixed(-0.04, 1), "-0.0");
        assert_eq!(to_fixed(-2.5, 0), "-3");
        assert_eq!(to_fixed(0.0, 2), "0.00");
        assert_eq!(to_fixed(f64::NAN, 1), "NaN");
        assert_eq!(to_fixed(f64::INFINITY, 1), "Infinity");
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        let mut dog = Watchdog::default();
        let hurt = |now: i64, health: f64, lag: i64| Sample { busy: false, health, lag: Some(lag), ..sample(now, 0) };
        dog.sample(&hurt(0, 20.0, 0));
        assert_eq!(
            dog.sample(&hurt(2000, 4.5, 8250)).into_iter().map(|warning| warning.message).collect::<Vec<_>>(),
            ["the process was held up for 8.3 s", "lost 15.5 health in one sample (4.5/20) at 0,64,0", "health 4.5/20 at 0,64,0"]
        );
    }
}
