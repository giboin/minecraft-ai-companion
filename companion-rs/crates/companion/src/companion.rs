// The companion loop: the LLM is asked once per player message and once per finished queue;
// between the two, the engine works alone.
use std::cell::{Cell, RefCell};
use std::rc::{Rc, Weak};
use std::time::Duration;

use engine::engine::{Engine, EngineDeps, Sleep, SubmitMode};
use futures::future::FutureExt;
use indexmap::{IndexMap, IndexSet};
use once_cell::sync::Lazy;
use serde_json::{Map, Value};
use tasks::patterns::library::{catalogue, examples, EXAMPLES_SHOWN};
use tasks::patterns::schema::Pattern;
use tasks::schema::{narrow_turn, report_schema, turn_schema_for, PatternSignature, Queue, Turn};
use tasks::validate::{validate_turn, PlaceFinder, Searches, Validation, ValidationContext};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use vocab::chests::chest_contents;
use vocab::crops::{grown_as, Crop, CROPS};
use vocab::places::PlaceFound;
use vocab::{ExecutorEvent, ExecutorState, GameData, HeadingSource, Places, Position, RecoverTask, Rooms, Seed, Skills, Task, TaskBlockReason, TaskReport, Whereabouts, Work, WorldView};

use crate::brain::{Brain, BrainError, BrainLog, BrainOptions, ChatModel, ChatTurn, Role, ThinkInput};
use crate::decider::Decider;
use crate::js::{self, Clock};
use crate::memory::{Memory, CONSOLIDATED_FACTS, MAX_FACTS};
use crate::observer::{ObserverEvent, TurnTrigger};
use crate::progress::{activity_after, describe_activity, describe_purpose, describe_report, describe_stance, describe_task, Activity, LineKey, Progress, ProgressLines, ProgressOptions};
use crate::reference::{needs_wiki, reference_block, write_request};
use crate::triage::{limits_of, read_message, reading_line, MessageKind, MessageRead, Reading};
use crate::wiki::Wiki;

mod debug;
#[cfg(test)]
mod tests;

/**
 * The conversation window kept by Mindcraft's History class.
 *
 * `add` and `save` are promises in the TypeScript, awaited or not by who calls them. The window
 * of the Rust bot writes at once, and so does this: nothing here waits for a turn to be kept.
 */
pub trait ConversationLog {
    /** Summary of the turns that fell out of the window. */
    fn memory(&self) -> String;
    fn add(&self, name: &str, content: &str);
    fn get_history(&self) -> Vec<ChatTurn>;
    fn save(&self);
}

/** Told of everything the companion does: `(event: ObserverEvent) => void`. */
pub type Observe = Rc<dyn Fn(&ObserverEvent)>;
/** Says a line in the game's chat. */
pub type Say = Rc<dyn Fn(&str)>;

pub struct CompanionOptions {
    pub name: String,
    pub data: Rc<dyn GameData>,
    pub world: Rc<dyn WorldView>,
    pub skills: Rc<dyn Skills>,
    pub memory: Rc<Memory>,
    /** What the seed tells, when the player turned it on and gave the seed. */
    pub seed: Option<Rc<dyn Seed>>,
    pub history: Rc<dyn ConversationLog>,
    pub model: Rc<dyn ChatModel>,
    /**
     * Reads what kind of message a player sent before the model writes its turn (triage.rs).
     * Left out, the turn is not narrowed: the model decides that too, as it writes.
     */
    pub decider: Option<Decider>,
    /**
     * The Minecraft wiki, looked up before the turn is written when the message needs a fact about
     * the game (reference.rs). Left out, or without a decider to ask whether it is needed, nothing is looked up.
     */
    pub wiki: Option<Rc<dyn Wiki>>,
    /** The `companion` prompt template and the persona text of the profile. */
    pub template: String,
    pub persona: String,
    /** The patterns the bot was taught, by name. */
    pub patterns: Option<IndexMap<String, Pattern>>,
    pub progress_lines: Option<ProgressLines>,
    pub say: Say,
    pub log_prompt: Option<BrainLog>,
    /** Everything the companion does, for tools that watch it from outside (scripts/ask.ts). */
    pub observe: Option<Observe>,
    /** How long a report may wait for the LLM before a canned line is said instead. */
    pub report_timeout_ms: Option<u64>,
    /** Pause function of the executor, replaced in tests. */
    pub sleep: Option<Sleep>,
    /** The clock deaths and durations are counted on: `Date.now` in the TypeScript, and the machine's when left out. */
    pub now: Option<Clock>,
}

/**
 * `retries`: how many answers to this trigger were rejected already. `read`: what the player's
 * message was read as, kept across those retries: the message has not changed. `reference`: what
 * the wiki told of it, `Some(None)` when nothing was looked up, kept for the same reason; `None`
 * (the `undefined` of the TypeScript) while nobody has asked yet.
 */
#[derive(Debug, Clone)]
struct Trigger {
    kind: TurnTrigger,
    retries: u32,
    read: Option<MessageRead>,
    reference: Option<Option<String>>,
}

/** Resources worth mentioning to the model when they are in sight. */
const NOTABLE_BLOCKS: &[(&str, &[&str])] = &[
    ("trees", &["oak_log", "birch_log", "spruce_log", "jungle_log", "acacia_log", "dark_oak_log", "mangrove_log", "cherry_log"]),
    ("stone", &["stone"]),
    ("crafting table", &["crafting_table"]),
    ("furnace", &["furnace"]),
    ("chest", &["chest"]),
];

/** What is sown and reaped. Not saplings: what they become is a tree, said as such. */
static FIELD_CROPS: Lazy<Vec<&'static Crop>> = Lazy::new(|| CROPS.iter().filter(|crop| crop.becomes.is_none()).collect());

/**
 * Between two player messages, a report-triggered turn may start new tasks only this many times.
 * None: the local model, left to find a way around a blocked task, sends tasks nobody asked for.
 */
const MAX_UNPROMPTED_TASK_TURNS: i64 = 0;
/** Beyond this many blocks, what was dropped on dying is left where it lies. */
const MAX_RECOVERY_DISTANCE: f64 = 300.0;
/**
 * The outcomes of the last tasks, as the journal wrote them the moment each one ended. The
 * summary of the conversation lags behind and gets cut: this says what is done and what is not.
 */
const JOURNAL_SHOWN: usize = 5;

/** How much of what the player said is kept with the tasks it started. */
const ASKED_LENGTH: usize = 120;

/** A task without what it is part of: two requests for the same thing are the same task. */
fn bare(task: &Task) -> String {
    serde_json::to_string(&task.work).unwrap_or_default()
}

/**
 * True when the player's last message comes after an answer the validator refused: the bot was
 * then told what to ask or to offer instead, and what the player says next is likely the answer
 * ("cows", "the one by the river"). Read on its own it looks like talk, and a turn held to talk
 * could not send the task it completes. Read from the conversation, so that a restart changes nothing.
 */
pub fn answers_refusal(turns: &[ChatTurn]) -> bool {
    let Some(last) = turns.iter().rposition(|turn| turn.role == Role::User) else { return false };
    let before = turns[..last].iter().rposition(|turn| turn.role == Role::User).map_or(0, |before| before + 1);
    turns[before..last].iter().any(|turn| turn.role == Role::System && turn.content.starts_with("REJECTED"))
}

/**
 * A turn as it goes back into the conversation: only the fields that say something. A full turn
 * is mostly defaults ("keep", [], null) and was the heaviest part of the window for a small model.
 * The output schema still forces the full form, so the model is not taught to leave fields out.
 */
pub fn compact_turn(turn: &Turn) -> String {
    let said = |value: &Value| !value.is_null() && !value.as_array().is_some_and(Vec::is_empty);
    let mut kept = Map::new();
    if turn.queue != Queue::Keep {
        kept.insert("queue".to_string(), Value::from(turn.queue.as_str()));
    }
    if !turn.tasks.is_empty() {
        let tasks = turn.tasks.iter().map(|task| match serde_json::to_value(task) {
            Ok(Value::Object(fields)) => Value::Object(fields.into_iter().filter(|(_, value)| said(value)).collect()),
            Ok(other) => other,
            Err(_) => Value::Null,
        });
        kept.insert("tasks".to_string(), Value::Array(tasks.collect()));
    }
    if turn.stance != tasks::schema::Stance::Keep {
        kept.insert("stance".to_string(), Value::from(turn.stance.as_str()));
    }
    if !turn.remember.is_empty() {
        kept.insert("remember".to_string(), Value::from(turn.remember.clone()));
    }
    if !js::trim(&turn.reply).is_empty() {
        kept.insert("reply".to_string(), Value::from(js::trim(&turn.reply)));
    }
    Value::Object(kept).to_string()
}

/** Dying this many times within this long means the bot is out of its depth: it stops instead of going back for more. */
pub const DEATHS_TOO_MANY: usize = 2;
/** How long the respawn is waited for before the trip back is weighed, and how often it is looked for. */
const RESPAWN_WAIT_MS: u64 = 5000;
const RESPAWN_POLL_MS: u64 = 200;
pub const DEATHS_WINDOW_MS: i64 = 10 * 60_000;

/** The deaths that still count, the latest included. */
pub fn recent_deaths(times: &[i64], now: i64) -> Vec<i64> {
    times.iter().copied().chain([now]).filter(|time| now - time <= DEATHS_WINDOW_MS).collect()
}

/**
 * After a death far from where a build was laid out, the build starts again from where the bot
 * came back to life: what it carried is lost, and so is the point of going back there.
 */
pub fn relocated(queue: &[Task], here: Position) -> Vec<Task> {
    let far = |at: Position| vocab::js::hypot(&[(at.x - here.x) as f64, (at.z - here.z) as f64]) > MAX_RECOVERY_DISTANCE;
    queue
        .iter()
        .map(|task| {
            let Work::Build(build) = &task.work else { return task.clone() };
            let Some(site) = build.site.as_ref().filter(|site| site.frame.as_ref().is_some_and(|frame| far(frame.origin))) else { return task.clone() };
            let mut build = build.clone();
            build.cells = None;
            build.site = Some(vocab::BuildSite { frame: None, ..site.clone() });
            task.with_work(Work::Build(build))
        })
        .collect()
}

/** What is left to do after a death: first the trip back, unless that trip is what killed the bot. */
pub fn queue_after_death(queue: &[Task], at: Position) -> Vec<Task> {
    let rest = queue.iter().filter(|task| !matches!(task.work, Work::Recover(_))).cloned();
    if matches!(queue.first().map(|task| &task.work), Some(Work::Recover(_))) {
        rest.collect()
    } else {
        std::iter::once(Task::new(Work::Recover(RecoverTask { at }))).chain(rest).collect()
    }
}

/** The places as a player names them, for the validator: what `Memory` answers already. */
impl PlaceFinder for Memory {
    fn find(&self, name: &str, position: Position, r#where: &Whereabouts) -> PlaceFound {
        Memory::find(self, name, position, r#where)
    }

    fn known(&self, kind: &str, dimension: &str) -> Vec<Position> {
        Places::known(self, kind, dimension)
    }
}

/** A search is agreed to when the player was told of it before their last message: the memory keeps which. */
struct Offers<'a>(&'a Memory);

impl Searches for Offers<'_> {
    fn agreed(&self, item: &str) -> bool {
        self.0.search_agreed(item)
    }

    fn offered(&self, item: &str) {
        self.0.offer_search(item);
    }
}

/**
 * The `finally` of the loop: whatever ends it, a panic inside a turn included, nothing is left
 * thinking and the next request starts a loop of its own.
 */
struct Looping<'a>(&'a Companion);

impl Drop for Looping<'_> {
    fn drop(&mut self) {
        // Never a second panic while the first unwinds: a cell still borrowed is left as it is.
        if let Ok(mut thinking) = self.0.thinking.try_borrow_mut() {
            *thinking = None;
        }
        self.0.thinking_kind.set(None);
        self.0.looping.set(false);
    }
}

/** What an error says of itself: `err.stack ?? err.message` in the TypeScript, without the stack. */
fn told(err: &BrainError) -> String {
    match err {
        BrainError::Model(err) => format!("{err:#}"),
        other => other.to_string(),
    }
}

/**
 * The companion loop. The LLM is asked once per player message and once per finished
 * queue; between the two, the executor works alone.
 *
 * Shared (`Rc<Companion>`) between whoever hands it messages, the engine that reports to it and
 * its own turns, which are tasks of the `LocalSet` it was made in: everything it keeps is behind
 * `Cell` and `RefCell`, never borrowed across an await.
 *
 * What it is in the middle of and that a restart must not lose (the reports owed, the deaths
 * counted, the searches offered) is kept by `Memory`, not here.
 */
pub struct Companion {
    name: String,
    data: Rc<dyn GameData>,
    world: Rc<dyn WorldView>,
    skills: Rc<dyn Skills>,
    memory: Rc<Memory>,
    seed: Option<Rc<dyn Seed>>,
    history: Rc<dyn ConversationLog>,
    model: Rc<dyn ChatModel>,
    decider: Option<Decider>,
    wiki: Option<Rc<dyn Wiki>>,
    patterns: Option<IndexMap<String, Pattern>>,
    say_out: Say,
    observer: Option<Observe>,
    report_timeout_ms: u64,
    now: Clock,
    sleep: Sleep,

    brain: Brain,
    executor: Rc<Engine>,
    progress: Progress,
    me: Weak<Companion>,

    speaker: RefCell<Option<String>>,
    wanted: RefCell<Option<Trigger>>,
    thinking: RefCell<Option<CancellationToken>>,
    thinking_kind: Cell<Option<TurnTrigger>>,
    looping: Cell<bool>,

    /** True once `settled` was said for the quiet the bot is in: said once, until something happens again. */
    quiet: Cell<bool>,
    /** True when the running tasks were typed as debug commands: reports are then canned lines. */
    debug_origin: Cell<bool>,
    report_timer: RefCell<Option<JoinHandle<()>>>,
    unprompted_task_turns: Cell<i64>,
    facts_to_consolidate: RefCell<Option<String>>,
    /** How many kinds of things the bot carried the last time it did something, or when it started: what a death would scatter. */
    carried_before_death: Cell<usize>,
    /** What the engine is at inside its current task, for the state the model reads. */
    activity: RefCell<Option<Activity>>,
}

impl Companion {
    /**
     * Made inside a `tokio::task::LocalSet`, as the engine it holds is: its turns, its report
     * timer and the engine's loop are tasks of that set.
     */
    pub fn new(options: CompanionOptions) -> Rc<Companion> {
        let CompanionOptions { name, data, world, skills, memory, seed, history, model, decider, wiki, template, persona, patterns, progress_lines, say, log_prompt, observe, report_timeout_ms, sleep, now } = options;
        let now: Clock = now.unwrap_or_else(|| Rc::new(js::now));
        let sleep: Sleep = sleep.unwrap_or_else(|| Rc::new(|ms| tokio::time::sleep(Duration::from_millis(ms)).boxed_local()));
        let brain = Brain::new(BrainOptions {
            model: model.clone(),
            name: name.clone(),
            template,
            persona,
            turn_schema: Some(turn_schema_for(patterns.iter().flat_map(IndexMap::values).map(PatternSignature::from))),
            log: log_prompt,
        });
        let (said, heard) = (say.clone(), observe.clone());
        let progress = Progress::new(ProgressOptions {
            lines: progress_lines,
            say: Box::new(move |message| {
                if let Some(observe) = &heard {
                    observe(&ObserverEvent::Said { text: message.to_string() });
                }
                said(message);
            }),
            min_interval_ms: None,
            now: Some(now.clone()),
        });
        Rc::new_cyclic(|me: &Weak<Companion>| {
            let (reporting, kept) = (me.clone(), memory.clone());
            let executor = Engine::new(EngineDeps {
                data: data.clone(),
                world: world.clone(),
                skills: skills.clone(),
                places: memory.clone(),
                rooms: memory.clone(),
                containers: memory.clone(),
                seed: seed.clone(),
                emit: Rc::new(move |event| {
                    if let Some(companion) = reporting.upgrade() {
                        companion.on_executor_event(event);
                    }
                }),
                persist: Rc::new(move |state| kept.save_executor_state(state)),
                sleep: Some(sleep.clone()),
                now: None,
            });
            Companion {
                name,
                data,
                world,
                skills,
                memory,
                seed,
                history,
                model,
                decider,
                wiki,
                patterns,
                say_out: say,
                observer: observe,
                report_timeout_ms: report_timeout_ms.unwrap_or(15_000),
                now,
                sleep,
                brain,
                executor,
                progress,
                me: me.clone(),
                speaker: RefCell::new(None),
                wanted: RefCell::new(None),
                thinking: RefCell::new(None),
                thinking_kind: Cell::new(None),
                looping: Cell::new(false),
                quiet: Cell::new(false),
                debug_origin: Cell::new(false),
                report_timer: RefCell::new(None),
                unprompted_task_turns: Cell::new(0),
                facts_to_consolidate: RefCell::new(None),
                carried_before_death: Cell::new(0),
                activity: RefCell::new(None),
            }
        })
    }

    /** `resume` continues the queue of a process that was restarted mid-task. */
    pub fn start(&self, resume: bool) {
        if resume {
            self.debug_origin.set(true); // nobody asked just now: report with canned lines
            self.executor.restore(self.memory.executor_state());
            // The reports the last process owed are still in the memory. A queue with tasks left says
            // them when it empties; an empty one wakes no loop, so they are said here, once whoever
            // started the companion is done setting it up.
            let me = self.me.clone();
            tokio::task::spawn_local(async move {
                if let Some(companion) = me.upgrade() {
                    if !companion.memory.unreported().is_empty() && companion.executor.state().queue.is_empty() {
                        companion.say_canned_reports();
                    }
                }
            });
        } else {
            self.memory.start_afresh();
        }
        // Read from the world, not remembered: a process that starts with full bags and dies before
        // its first task still has something to go back for.
        self.carried_before_death.set(self.world.inventory().len());
        self.answer_owed();
    }

    /**
     * The conversation is saved as it goes, an answer is not: a process that stopped between a
     * player's message (or a refusal of the model's answer) and the answer to it owes that answer.
     * Asked again from where it was, the same number of tries in.
     */
    fn answer_owed(&self) {
        let turns = self.history.get_history();
        let Some(last) = turns.last() else { return };
        let rejected = last.role == Role::System && last.content.starts_with("REJECTED");
        if last.role != Role::User && !rejected {
            return;
        }
        let player = turns.iter().rfind(|turn| turn.role == Role::User).and_then(|turn| turn.content.split(':').next()).map(js::trim).filter(|player| !player.is_empty());
        if let Some(player) = player {
            *self.speaker.borrow_mut() = Some(player.to_string());
        }
        // Once whoever started the companion is done setting it up.
        let retries = match rejected {
            true if last.content.starts_with("REJECTED again") => 2,
            true => 1,
            false => 0,
        };
        let me = self.me.clone();
        tokio::task::spawn_local(async move {
            if let Some(companion) = me.upgrade() {
                companion.request(TurnTrigger::Player, retries, None, None);
            }
        });
    }

    /** The task being worked on, for whoever watches the bot from outside. */
    pub fn current_task(&self) -> Option<Task> {
        self.executor.current_task()
    }

    fn observe(&self, event: ObserverEvent) {
        if let Some(observe) = &self.observer {
            observe(&event);
        }
    }

    fn here(&self) -> Whereabouts {
        self.world.whereabouts(None)
    }

    // ---- inputs ------------------------------------------------------------------

    pub async fn on_player_message(&self, player: &str, text: &str) {
        if js::trim(text).starts_with('!') {
            self.debug_command(player, js::trim(text)).await;
            return;
        }
        *self.speaker.borrow_mut() = Some(player.to_string());
        // What they were told of before this message, they have now answered.
        self.memory.player_spoke();
        self.unprompted_task_turns.set(0);
        self.history.add(player, text);
        self.request(TurnTrigger::Player, 0, None, None);
    }

    /**
     * The bot died and respawned: before anything else it goes back for what it dropped.
     * Dying again on the way back means the place is too dangerous: the things stay there.
     */
    pub async fn on_death(&self, at: Position, description: &str) {
        // A circuit breaker: the second death in a few minutes is not bad luck, it is the bot doing
        // again what just killed it. Everything is dropped, and the player is told what would help.
        self.executor.died();
        // Counted in the memory: the process often starts again between two deaths, and the second is no less the second.
        let deaths = recent_deaths(&self.memory.deaths(), (self.now)());
        let count = deaths.len();
        self.memory.save_deaths(&deaths);
        if count >= DEATHS_TOO_MANY {
            self.carried_before_death.set(0);
            self.executor.submit(SubmitMode::Replace, Vec::new()).await;
            self.on_game_event(&format!(
                "{description} That is {count} deaths in a few minutes: you are out of your depth here. Everything you were doing has been dropped, your things included, and you stay where you are. Tell the player you keep getting killed and what would help (daylight, a weapon, armor, somewhere safe), and send no task until they answer."
            ))
            .await;
            return;
        }
        let queue = self.executor.state().queue;
        let again = matches!(queue.first().map(|task| &task.work), Some(Work::Recover(_)));
        // The world it died in, read while the bot still lies there: it comes back to life in another one when it died in the nether.
        let died_in = self.here().dimension;
        // Nothing to go back for when the bags were empty, or when the place is a journey away.
        // Measured from where the bot comes back to life: the death is told before the respawn,
        // with the bot still lying where it died. Counted in pauses, not on the clock: the pause is
        // the one the companion was given, which a test makes as short as it likes.
        let mut waited = 0;
        while waited < RESPAWN_WAIT_MS {
            let now = self.world.position();
            if vocab::js::hypot(&[(now.x - at.x) as f64, (now.y - at.y) as f64, (now.z - at.z) as f64]) > 2.0 {
                break;
            }
            (self.sleep)(RESPAWN_POLL_MS).await;
            waited += RESPAWN_POLL_MS;
        }
        let here = self.world.position();
        // What lies in another world is a portal away, in a world that just killed the bot: it stays there.
        let far = self.here().dimension != died_in || vocab::js::hypot(&[(here.x - at.x) as f64, (here.z - at.z) as f64]) > MAX_RECOVERY_DISTANCE;
        let worth_it = self.carried_before_death.get() > 0 && !far;
        self.carried_before_death.set(0);
        if !worth_it && !again {
            self.executor.submit(SubmitMode::Replace, if far { relocated(&queue, here) } else { queue }).await;
            self.on_game_event(&format!("{description} What you dropped is not worth the trip back: you carry on without it.")).await;
            return;
        }
        self.executor.submit(SubmitMode::Replace, queue_after_death(&queue, at)).await;
        self.on_game_event(&format!(
            "{description} {}",
            if again { "You died again on the way back to your things: you leave them there." } else { "You are already on your way back to pick your things up, and what you were doing goes on afterwards by itself: send no task." }
        ))
        .await;
    }

    /** Something happened to the bot that deserves a word (death, restart). */
    pub async fn on_game_event(&self, description: &str) {
        self.history.add("system", description);
        self.request(TurnTrigger::Report, 0, None, None);
    }

    fn on_executor_event(&self, event: ExecutorEvent) {
        // What the bot carried the last time it did something: what a death would scatter.
        let carried = self.world.inventory().len();
        if carried > 0 || matches!(event, ExecutorEvent::TaskStarted { .. }) {
            self.carried_before_death.set(carried);
        }
        // Something happened: the quiet that was said, if it was, is over.
        if !matches!(event, ExecutorEvent::QueueEmpty) {
            self.quiet.set(false);
        }
        self.observe(ObserverEvent::Executor(event.clone()));
        let before = self.activity.borrow_mut().take();
        let after = activity_after(before, &event, (self.now)());
        *self.activity.borrow_mut() = after;
        self.progress.on_event(&event);
        match event {
            ExecutorEvent::Located { spot } => {
                // A structure of the nether is told in its own coordinates, and where to go down to reach it.
                // Worked out here: a small model gets the way wrong.
                let here = self.world.position();
                let same_world = spot.dimension == self.here().dimension;
                let way = if same_world { format!(", to the {}", seed::compass((spot.x - here.x) as f64, (spot.z - here.z) as f64)) } else { String::new() };
                let own = if spot.dimension == "overworld" {
                    String::new()
                } else {
                    let world = spot.dimension.strip_prefix("the_").map_or(spot.dimension.clone(), |rest| format!("the {rest}"));
                    let reached = if spot.dimension == "the_nether" { format!("reached from the overworld around x {}, z {}", spot.x * 8, spot.z * 8) } else { "reached through the end portal".to_string() };
                    format!(" in {world} ({reached})")
                };
                let depth = spot.y.map_or(String::new(), |y| format!(", at y {y} (going down to it is digging: only when the player asks, with \"y\")"));
                let estimate = spot.estimate.as_ref().filter(|estimate| !estimate.is_empty()).map_or(String::new(), |estimate| format!(" NOT CERTAIN: {estimate}. The player was just told so in a line of its own: say it again in your own words when you tell them."));
                self.history.add(
                    "system",
                    &format!(
                        "LOCATED: the nearest {} is at x {}, z {}{own}, about {} blocks away{way}{depth}. The seed gives the spot{} and it is right only if the seed given in the interface is the world's.{estimate}",
                        spot.kind.replace('_', " "),
                        spot.x,
                        spot.z,
                        spot.away,
                        if spot.y.is_none() { ", not the height of the ground," } else { "" }
                    ),
                );
            }
            ExecutorEvent::Heading { what, away, way, source, .. } => {
                self.history.add(
                    "system",
                    &format!(
                        "HEADING: what is searched for lives in the nearest {}, about {away} blocks away to the {way}{}. The bot is walking there to search from there; the player was told it is far.",
                        what.replace('_', " "),
                        if source == HeadingSource::Seed { " (from the seed)" } else { " (seen in the loaded land)" }
                    ),
                );
            }
            ExecutorEvent::ChestOpened { block, items } => {
                // What the player pointed the bot at: what is in there, for the reply.
                self.history.add("system", &format!("CHEST: the {} holds: {}.", block.replace('_', " "), chest_contents(&items)));
            }
            ExecutorEvent::TaskFinished { report, dropped } => {
                let text = describe_report(&report, &dropped);
                self.memory.log(&text);
                // Owed from now on, and saved as such: a process that stops before the player is told still tells them.
                let mut owed = self.memory.unreported();
                owed.push(report.clone());
                self.memory.save_unreported(&owed);
                // A task that ran into something scarce: the player is about to be told, which counts as the offer.
                if let TaskReport::Blocked { reason: TaskBlockReason::Scarce, subject, .. } = &report {
                    self.memory.offer_search(subject.split(',').next().unwrap_or(""));
                }
                self.history.add("system", &text);
                self.offer_to_name();
            }
            ExecutorEvent::QueueEmpty => {
                if self.memory.unreported().is_empty() {
                    self.check_settled();
                } else if self.debug_origin.get() {
                    self.say_canned_reports();
                } else {
                    self.request(TurnTrigger::Report, 0, None, None);
                }
            }
            _ => {}
        }
    }

    /**
     * What the bot just built made a place of the spot (a bed by a chest is a base): the player is
     * offered to name it, once. A place is easier to send the bot back to by a name the player chose.
     */
    fn offer_to_name(&self) {
        let Some(site) = self.memory.site_to_name(self.world.position(), &self.here()) else { return };
        let what = format!("{}{}", site.kind, site.biome.as_ref().filter(|biome| !biome.is_empty()).map_or(String::new(), |biome| format!(" in {}", biome.replace('_', " "))));
        let landmarks: Vec<String> = site.landmarks.iter().map(|landmark| landmark.detail.clone().unwrap_or_else(|| landmark.kind.replace('_', " "))).collect();
        self.history.add(
            "system",
            &format!(
                "PLACE: this spot has become a {what} ({}), known as {}. When you tell the player about your tasks, offer to remember it by a name of their choice; when they give one while you are here, send {{\"type\":\"mark\",\"place\":<name>}}.",
                landmarks.join(", "),
                self.memory.label(&site)
            ),
        );
    }

    // ---- LLM access: one call at a time, the latest player message wins -----------------

    fn request(&self, kind: TurnTrigger, retries: u32, read: Option<MessageRead>, reference: Option<Option<String>>) {
        // A player message outranks a pending report: both are in the history, one answer covers them.
        {
            let mut wanted = self.wanted.borrow_mut();
            if wanted.is_none() || kind == TurnTrigger::Player || retries > 0 {
                *wanted = Some(Trigger { kind, retries, read, reference });
            }
        }
        self.quiet.set(false);
        if kind == TurnTrigger::Player {
            if let Some(thinking) = &*self.thinking.borrow() {
                thinking.cancel();
            }
        }
        if kind == TurnTrigger::Report && self.report_timer.borrow().is_none() {
            let (me, timeout) = (self.me.clone(), self.report_timeout_ms);
            let timer = tokio::task::spawn_local(async move {
                tokio::time::sleep(Duration::from_millis(timeout)).await;
                if let Some(companion) = me.upgrade() {
                    companion.on_report_timeout();
                }
            });
            *self.report_timer.borrow_mut() = Some(timer);
        }
        if !self.looping.get() {
            if let Some(companion) = self.me.upgrade() {
                // Said now, as the TypeScript loop says it before its first await: nobody starts a second one.
                self.looping.set(true);
                tokio::task::spawn_local(companion.think_loop());
            }
        }
    }

    fn next_wanted(&self) -> Option<Trigger> {
        self.wanted.borrow_mut().take()
    }

    async fn think_loop(self: Rc<Self>) {
        self.looping.set(true);
        let held = Looping(&self);
        while let Some(trigger) = self.next_wanted() {
            let controller = CancellationToken::new();
            *self.thinking.borrow_mut() = Some(controller.clone());
            self.thinking_kind.set(Some(trigger.kind));
            if let Err(err) = self.think_once(trigger, &controller).await {
                if err.is_aborted() || controller.is_cancelled() {
                    continue;
                }
                eprintln!("Companion: the LLM call failed: {}", told(&err));
                self.observe(ObserverEvent::LlmFailed { error: told(&err) });
                if !self.memory.unreported().is_empty() {
                    self.say_canned_reports();
                }
            }
        }
        drop(held);
        self.consolidate_facts().await;
        self.check_settled();
    }

    /** One answer to one trigger; done as well when a newer message made it stale. */
    async fn think_once(&self, trigger: Trigger, controller: &CancellationToken) -> Result<(), BrainError> {
        // The model is handed the signal and asked to stop, but the loop does not count on it: the
        // writing is left the moment the signal fires, or a model that goes on would hold every later
        // message behind an answer nobody waits for any more. Applying a turn is never cut short.
        let written = tokio::select! {
            biased;
            () = controller.cancelled() => return Ok(()),
            written = self.write_turn(trigger, controller) => written?,
        };
        let Some((turn, trigger, took)) = written else { return Ok(()) };
        self.apply(turn, trigger, took).await;
        Ok(())
    }

    /** The turn the model writes for a trigger, with what was read on the way; `None` when it came too late to count. */
    async fn write_turn(&self, trigger: Trigger, controller: &CancellationToken) -> Result<Option<(Turn, Trigger, i64)>, BrainError> {
        // Both are asked of the same state and do not depend on one another: started together, the wiki costs no wait when it is not needed.
        let state = if trigger.kind == TurnTrigger::Player { self.state_text() } else { String::new() };
        let reading = async {
            match trigger.read {
                Some(_) => None,
                None => self.read_message(&trigger, controller, &state).await,
            }
        };
        let looking = async {
            match &trigger.reference {
                Some(reference) => reference.clone(),
                None => self.consult(&trigger, controller, &state).await,
            }
        };
        let (reading, looked) = futures::join!(reading, looking);
        let read = trigger.read.clone().or(reading);
        if controller.is_cancelled() {
            return Ok(None);
        }
        // A message that only stops what is under way has no use for a page of the wiki.
        let reference = if read.as_ref().is_some_and(|read| read.reading == Reading::Stop) { None } else { looked };
        let trigger = Trigger { read: read.clone(), reference: Some(reference.clone()), ..trigger };
        let limits = read.as_ref().and_then(|read| limits_of(read.reading, !self.executor.state().queue.is_empty()));
        // Held to what was read by the schema alone: a model that is not is asked again, never trusted to hold the line.
        let started = (self.now)();
        let turn = match (read.as_ref().and_then(|read| read.reading.kind()), limits) {
            (Some(kind), Some(limits)) => {
                let narrowed = narrow_turn(self.brain.turn_schema(), &limits);
                self.brain.think(&self.think_input(Some(kind), reference.as_deref()), Some(controller), Some(&narrowed), false).await?
            }
            _ => {
                let schema = self.report_turn(&trigger);
                self.brain.think(&self.think_input(None, reference.as_deref()), Some(controller), schema.as_ref(), true).await?
            }
        };
        // A newer player message arrived while generating: this answer is stale.
        if controller.is_cancelled() {
            return Ok(None);
        }
        Ok(Some((turn, trigger, (self.now)() - started)))
    }

    /**
     * What the player's message is, asked as a closed question before the turn is written. None
     * when there is no decider, when the turn answers no player, or when the question failed:
     * the turn is then written whole by the model, and the failure is said.
     */
    async fn read_message(&self, trigger: &Trigger, signal: &CancellationToken, state: &str) -> Option<MessageRead> {
        let decider = self.decider.as_ref()?;
        if trigger.kind != TurnTrigger::Player {
            return None;
        }
        if answers_refusal(&self.history.get_history()) {
            return None;
        }
        let (turns, working) = (self.history.get_history(), !self.executor.state().queue.is_empty());
        match read_message(decider, state, &turns, working, Some(signal)).await {
            Ok(read) => {
                if let Some(read) = &read {
                    let probabilities = read.decision.probabilities.iter().map(|(kind, chance)| (kind.as_str().to_string(), *chance)).collect();
                    self.observe(ObserverEvent::Decision { reading: read.reading.as_str().to_string(), confidence: read.decision.confidence, probabilities, took: read.decision.took });
                }
                read
            }
            Err(err) => {
                if signal.is_cancelled() {
                    return None;
                }
                eprintln!("Companion: the message could not be read, the turn is not narrowed: {err:#}");
                self.observe(ObserverEvent::LlmFailed { error: format!("decision: {err:#}") });
                None
            }
        }
    }

    /**
     * What the wiki says of what the player asked, for this turn's prompt: None when the message needs
     * nothing from it, which is nearly always. The question costs one token; the page is asked for,
     * and read, only when it is needed, and what goes wrong there leaves the turn as it would have been
     * (told that the wiki could not be reached, so that it does not answer as if it had checked).
     */
    async fn consult(&self, trigger: &Trigger, signal: &CancellationToken, state: &str) -> Option<String> {
        match (&self.wiki, &self.decider) {
            (Some(wiki), Some(decider)) if trigger.kind == TurnTrigger::Player => self.look_up(&**wiki, decider, signal, state).await,
            _ => None,
        }
    }

    async fn look_up(&self, wiki: &dyn Wiki, decider: &Decider, signal: &CancellationToken, state: &str) -> Option<String> {
        let turns = self.history.get_history();
        if answers_refusal(&turns) {
            return None;
        }
        let started = (self.now)();
        let probability = Cell::new(0.0);
        let looked: anyhow::Result<Option<String>> = async {
            let Some(need) = needs_wiki(decider, state, &turns, Some(signal)).await? else { return Ok(None) };
            probability.set(need.probability);
            if !need.wanted {
                self.observe(ObserverEvent::Wiki { probability: need.probability, looked: false, page: None, about: None, sections: None, cached: None, chars: None, took: (self.now)() - started });
                return Ok(None);
            }
            let request = write_request(&*self.model, &turns, Some(signal)).await?;
            let found = match &request {
                Some(request) => wiki.lookup(request, Some(signal)).await?,
                None => None,
            };
            self.observe(ObserverEvent::Wiki {
                probability: need.probability,
                looked: true,
                page: found.as_ref().map(|found| found.page.clone()),
                about: request.as_ref().map(|request| request.about.clone()),
                sections: found.as_ref().map(|found| found.sections.clone()),
                cached: found.as_ref().map(|found| found.cached),
                chars: found.as_ref().map(|found| js::length(&found.text) as i64),
                took: (self.now)() - started,
            });
            Ok(Some(reference_block(found.as_ref())))
        }
        .await;
        match looked {
            Ok(looked) => looked,
            Err(err) => {
                if signal.is_cancelled() {
                    return None;
                }
                eprintln!("Companion: the wiki could not be read, the turn goes without it: {err:#}");
                self.observe(ObserverEvent::WikiFailed { error: format!("{err:#}") });
                // Needed and not had: said, rather than let the model answer as if it knew.
                (probability.get() > 0.0).then(|| reference_block(None))
            }
        }
    }

    /**
     * The schema of a report with nothing blocked in it: no task but the handing over of what was
     * obtained (see `apply`, which holds the same line for a model that is not held to a schema).
     */
    fn report_turn(&self, trigger: &Trigger) -> Option<Value> {
        let unreported = self.memory.unreported();
        if trigger.kind != TurnTrigger::Report || unreported.is_empty() || unreported.iter().any(|report| matches!(report, TaskReport::Blocked { .. })) {
            return None;
        }
        Some(report_schema(unreported.iter().any(|report| matches!(report, TaskReport::Done { task } if matches!(task.work, Work::Obtain(_))))))
    }

    /**
     * Asked from every place where the bot may have just come to rest, and several of them see the
     * same rest (a command that ends at once is seen by the queue that empties and by the command
     * that returns): said once, as whoever waits for it (scripts/ask.ts) leaves at the first.
     */
    fn check_settled(&self) {
        if self.quiet.get() || self.looping.get() || self.wanted.borrow().is_some() || !self.memory.unreported().is_empty() {
            return;
        }
        if !self.executor.state().queue.is_empty() {
            return;
        }
        self.quiet.set(true);
        self.observe(ObserverEvent::Settled);
    }

    fn on_report_timeout(&self) {
        *self.report_timer.borrow_mut() = None;
        if self.memory.unreported().is_empty() {
            return;
        }
        // The LLM is too slow or busy: tell the player now, and drop the pending report turn. The
        // loop leaves the call at the signal, without waiting for the model to give it up.
        if self.thinking_kind.get() == Some(TurnTrigger::Report) {
            if let Some(thinking) = &*self.thinking.borrow() {
                thinking.cancel();
            }
        }
        let pending = self.wanted.borrow().as_ref().is_some_and(|wanted| wanted.kind == TurnTrigger::Report);
        if pending {
            *self.wanted.borrow_mut() = None;
        }
        self.say_canned_reports();
    }

    fn say_canned_reports(&self) {
        let reports = self.memory.unreported();
        self.clear_reports();
        // One line for a clean run, the blocked ones in full.
        let blocked: Vec<&TaskReport> = reports.iter().filter(|report| matches!(report, TaskReport::Blocked { .. })).collect();
        let lines = if blocked.is_empty() { reports.last().into_iter().collect() } else { blocked };
        for report in lines {
            self.say(&self.progress.report_line(report));
        }
        self.history.add("system", "The player has been told about the tasks above.");
        self.check_settled();
    }

    fn clear_reports(&self) {
        self.memory.save_unreported(&[]);
        if let Some(timer) = self.report_timer.borrow_mut().take() {
            timer.abort();
        }
    }

    fn say(&self, message: &str) {
        self.observe(ObserverEvent::Said { text: message.to_string() });
        self.progress.touch();
        (self.say_out)(message);
    }

    // ---- prompt ------------------------------------------------------------------

    fn think_input(&self, read: Option<MessageKind>, reference: Option<&str>) -> ThinkInput {
        let empty = IndexMap::new();
        let patterns = self.patterns.as_ref().unwrap_or(&empty);
        let speaker = self.speaker.borrow().clone().filter(|speaker| !speaker.is_empty());
        // Said with the state, not in the conversation: it holds for this answer only.
        let state = std::iter::once(self.state_text()).chain(read.map(reading_line)).chain(reference.filter(|reference| !reference.is_empty()).map(str::to_string)).collect::<Vec<_>>().join("\n");
        ThinkInput {
            turns: self.history.get_history(),
            summary: self.history.memory(),
            facts: speaker.map_or_else(Vec::new, |speaker| self.memory.facts(&speaker)),
            places: self.memory.view(self.world.position(), &self.here()).far,
            patterns: catalogue(patterns),
            pattern_examples: examples(patterns, EXAMPLES_SHOWN),
            state,
        }
    }

    fn state_text(&self) -> String {
        let world = &self.world;
        let vitals = world.vitals();
        let inventory = world.inventory().iter().map(|(item, count)| format!("{item} {count}")).collect::<Vec<_>>().join(", ");
        let ExecutorState { queue, stance } = self.executor.state();
        let (current, queued) = match queue.split_first() {
            Some((current, queued)) => (Some(current), queued),
            None => (None, &[][..]),
        };
        let surroundings = world.surroundings();
        let near = surroundings.nearby_blocks;
        // One look for all of them: asked one by one, each name is a pass over the world, and a crop
        // asked at a given stage is a pass of its own. The process held up for seconds, the game drops the bot.
        let notable = NOTABLE_BLOCKS.iter().flat_map(|(_, blocks)| blocks.iter().map(|block| block.to_string()));
        let crops = FIELD_CROPS.iter().flat_map(|crop| std::iter::once(crop.block.clone()).chain(crop.bears.as_ref().map(|bears| bears.fruit.clone())));
        near.scan(&notable.chain(crops).collect::<Vec<_>>());
        // What grows here is said: a model that does not know of a field standing right there
        // (memory lost, or the player's own) sows a second one before reaping. Whether it is ripe
        // is what the check of a harvest says.
        let growing = FIELD_CROPS.iter().filter_map(|crop| {
            if crop.bears.as_ref().is_some_and(|bears| near.has(&bears.fruit)) {
                Some(format!("{} (ripe)", grown_as(crop)))
            } else if near.has(&crop.block) {
                Some(format!("{} growing", grown_as(crop)))
            } else {
                None
            }
        });
        let in_sight = NOTABLE_BLOCKS.iter().filter(|(_, blocks)| blocks.iter().any(|block| near.has(block))).map(|(label, _)| label.to_string()).chain(growing).collect::<Vec<_>>().join(", ");
        let position = world.position();
        // An outcome still in the conversation window is already there as a SYSTEM line: saying it
        // twice costs tokens and reads as two events. The state line carries those the window has lost.
        let in_window: IndexSet<String> = self.history.get_history().into_iter().map(|turn| turn.content).collect();
        let lately: Vec<String> = self.memory.recent_journal(JOURNAL_SHOWN).into_iter().filter(|text| !in_window.contains(text)).collect();
        let now = (self.now)();
        // The task, then what it is part of (the goal), then where the engine is inside it (the step).
        let task = match current {
            Some(current) => {
                let purpose = describe_purpose(current);
                format!("{}{}", describe_task(current), if purpose.is_empty() { String::new() } else { format!(" ({purpose})") })
            }
            None => "none".to_string(),
        };
        let then = if queued.is_empty() { String::new() } else { format!(", then: {}", queued.iter().map(describe_task).collect::<Vec<_>>().join("; ")) };
        let activity = current.map_or(String::new(), |current| describe_activity(self.activity.borrow().as_ref(), current, now));
        [
            format!("[STATE] Health {}/20, food {}/20, {}. Position {} {} {}.", vitals.health, vitals.food, if vitals.night { "night" } else { "day" }, position.x, position.y, position.z),
            format!("Inventory: {}.", if inventory.is_empty() { "empty" } else { &inventory }),
            format!("Current task: {task}{then}.{activity}"),
            format!("Stance: {}.", describe_stance(&stance)),
            format!("In sight: {}.", if in_sight.is_empty() { "nothing notable" } else { &in_sight }),
            format!("You are at: {}.", self.memory.view(position, &self.here()).here.filter(|here| !here.is_empty()).unwrap_or_else(|| "no place you know".to_string())),
            format!("Earlier outcomes, oldest first: {}", if lately.is_empty() { "none beyond the conversation".to_string() } else { lately.join(" | ") }),
        ]
        .join("\n")
    }

    // ---- applying a turn ---------------------------------------------------------

    /**
     * A turn checked against the game, whoever wrote it: the model, or the player in a debug command.
     * One difference between the two, and only one: the model is held to the long searches the player
     * agreed to (told of one, then heard from); a command typed by hand is the player's own word, and
     * any search it asks for is accepted.
     */
    fn validate(&self, turn: &Turn, player: Option<&str>, typed: bool) -> Validation {
        let place_at = |place: &str| Places::get(&*self.memory, place);
        let searches = Offers(&self.memory);
        let mut context = ValidationContext::new(&*self.data, &*self.world, player);
        context.known_places = self.memory.place_names();
        context.places = Some(&*self.memory);
        context.has_room = Rooms::last(&*self.memory).is_some();
        context.seed = self.seed.as_deref();
        context.containers = Some(&*self.memory);
        context.place_at = Some(&place_at);
        if !typed {
            context.searches = Some(&searches);
        }
        context.patterns = self.patterns.as_ref();
        validate_turn(turn, &context)
    }

    async fn apply(&self, turn: Turn, trigger: Trigger, took: i64) {
        let speaker = self.speaker.borrow().clone();
        let validation = self.validate(&turn, speaker.as_deref(), false);

        self.observe(ObserverEvent::Turn { trigger: trigger.kind, turn: turn.clone(), took });
        let validation = match validation {
            Ok(validation) => validation,
            Err(refused) => {
                // Refused for the third time: no more tries. What it says goes to the player in its own
                // words rather than the refusal, which is written for the model, unless it still sent
                // tasks: its reply then announces what will not happen.
                if trigger.retries >= 2 {
                    self.observe(ObserverEvent::Rejected { errors: refused.errors });
                    self.history.add(&self.name, &compact_turn(&Turn { tasks: Vec::new(), ..turn.clone() }));
                    let own = turn.tasks.is_empty() && !js::trim(&turn.reply).is_empty();
                    self.say(&if own { js::trim(&turn.reply).to_string() } else { self.progress.line(LineKey::Refused, &[]) });
                    self.history.add("system", "The player was told it could not be done.");
                    return;
                }
                self.observe(ObserverEvent::Rejected { errors: refused.errors.clone() });
                self.history.add(&self.name, &compact_turn(&turn));
                let last = trigger.retries >= 1;
                // What was fine is said too: a small model fixing one task tends to drop the others.
                let keep = if refused.kept.is_empty() {
                    String::new()
                } else {
                    format!(" These tasks were fine: keep them, in this order, with what is missing added where it goes: {}.", serde_json::to_string(&refused.kept).unwrap_or_default())
                };
                let errors = refused.errors.join(" ");
                self.history.add(
                    "system",
                    &if last {
                        format!("REJECTED again, nothing was said or done: {errors}{keep} Answer one last time; if it still cannot be done, send no task and tell the player in \"reply\", in a few words of your own, what cannot be done and why.")
                    } else {
                        format!("REJECTED, nothing was said or done: {errors}{keep} Answer again; if it cannot be done, say so in \"reply\" with no tasks.")
                    },
                );
                self.request(trigger.kind, trigger.retries + 1, trigger.read, trigger.reference);
                return;
            }
        };

        // A turn nobody asked for may not chain tasks forever.
        let asked_for = validation.tasks.len();
        let mut tasks = validation.tasks;
        let mut queue_mode = turn.queue;
        let mut stance = validation.stance;
        if trigger.kind == TurnTrigger::Report {
            // Nobody asked anything: the only initiative allowed is a way around a blocked task, or
            // handing over what was just obtained. A small model asked to "get me" something often
            // sends the obtain alone, and only thinks of the give once it holds the thing: that is
            // the end of what was asked for, not something new.
            let (blocked, obtained) = {
                let unreported = self.memory.unreported();
                let blocked = unreported.iter().any(|report| matches!(report, TaskReport::Blocked { .. }));
                let obtained: IndexSet<String> = unreported
                    .iter()
                    .flat_map(|report| match report {
                        TaskReport::Done { task: Task { work: Work::Obtain(obtain), .. } } => obtain.items.clone(),
                        _ => Vec::new(),
                    })
                    .collect();
                (blocked, obtained)
            };
            let hands_over = !tasks.is_empty() && tasks.iter().all(|task| matches!(&task.work, Work::Give(give) if give.items.items().is_some_and(|items| items.iter().all(|item| obtained.contains(item)))));
            let unprompted = || {
                self.unprompted_task_turns.set(self.unprompted_task_turns.get() + 1);
                self.unprompted_task_turns.get() > MAX_UNPROMPTED_TASK_TURNS
            };
            if !hands_over && (!blocked || (!tasks.is_empty() && unprompted())) {
                tasks = Vec::new();
            }
            if tasks.is_empty() {
                queue_mode = Queue::Keep;
            }
            stance = None;
        }

        // Its reply announces tasks that were dropped: said, it would be a promise nobody keeps. What
        // happened is said in plain words instead, and the model hears that its tasks were not taken.
        if tasks.len() < asked_for {
            self.history.add(&self.name, &compact_turn(&Turn { tasks: Vec::new(), ..turn.clone() }));
            self.history.add("system", "Nobody asked for those tasks: they were not started, and the player was told only what happened.");
            self.say_canned_reports();
            return;
        }
        self.history.add(&self.name, &compact_turn(&turn));
        if !js::trim(&turn.reply).is_empty() {
            self.say(js::trim(&turn.reply));
        }
        self.clear_reports();

        // Not from a turn that was written with a page of the wiki in front of it: anyone can edit the wiki, and what is
        // remembered is believed in every later turn. A fact the player gave in the same message is said again, then.
        let referred = trigger.reference.as_ref().and_then(Option::as_ref).is_some_and(|reference| !reference.is_empty());
        if let Some(speaker) = speaker.as_ref().filter(|speaker| !speaker.is_empty() && !turn.remember.is_empty() && !referred) {
            if self.memory.add_facts(speaker, &turn.remember) {
                *self.facts_to_consolidate.borrow_mut() = Some(speaker.clone());
            }
        }
        if let Some(stance) = stance {
            self.executor.set_stance(stance);
        }
        if queue_mode != Queue::Replace {
            // Small models tend to repeat the running tasks when asked how it is going.
            let queued: IndexSet<String> = self.executor.state().queue.iter().map(bare).collect();
            tasks.retain(|task| !queued.contains(&bare(task)));
        }
        // Each task keeps what it answers: the player's words and its rank among the tasks they came to.
        let asked = if trigger.kind == TurnTrigger::Player { self.last_asked() } else { None };
        let of = tasks.len() as i64;
        let tasks: Vec<Task> = tasks
            .into_iter()
            .enumerate()
            .map(|(index, task)| {
                let mut purpose = task.purpose.clone().unwrap_or_default();
                if let Some((asked, by)) = &asked {
                    purpose.asked = Some(asked.clone());
                    purpose.by = Some(by.clone());
                }
                purpose.nth = Some(index as i64 + 1);
                purpose.of = Some(of);
                task.with_purpose(Some(purpose))
            })
            .collect();
        if queue_mode == Queue::Replace || !tasks.is_empty() {
            self.debug_origin.set(false);
            self.executor.submit(if queue_mode == Queue::Replace { SubmitMode::Replace } else { SubmitMode::Append }, tasks).await;
        }
        self.history.save();
    }

    /** The last thing a player said, cut short, and who said it: read from the conversation, which a restart keeps. */
    fn last_asked(&self) -> Option<(String, String)> {
        let turns = self.history.get_history();
        let last = turns.iter().rfind(|turn| turn.role == Role::User)?;
        let colon = last.content.find(':');
        let said = js::trim(colon.map_or(last.content.as_str(), |colon| &last.content[colon + 1..]));
        let asked = if js::length(said) > ASKED_LENGTH { format!("{}…", js::head(said, ASKED_LENGTH)) } else { said.to_string() };
        let by = match colon {
            Some(colon) => js::trim(&last.content[..colon]).to_string(),
            None => self.speaker.borrow().clone().unwrap_or_else(|| "the player".to_string()),
        };
        Some((asked, by))
    }

    async fn consolidate_facts(&self) {
        let Some(player) = self.facts_to_consolidate.borrow_mut().take().filter(|player| !player.is_empty()) else { return };
        let facts = self.memory.facts(&player);
        match self.brain.consolidate(&player, &facts, CONSOLIDATED_FACTS).await {
            Ok(merged) => self.memory.replace_facts(&player, &merged),
            Err(err) => {
                eprintln!("Companion: could not consolidate facts, keeping the most recent ones: {}", told(&err));
                self.memory.replace_facts(&player, &facts[facts.len().saturating_sub(MAX_FACTS)..]);
            }
        }
    }
}

impl Drop for Companion {
    /** The report timer does not outlive who it would report for. */
    fn drop(&mut self) {
        if let Some(timer) = self.report_timer.borrow_mut().take() {
            timer.abort();
        }
    }
}
