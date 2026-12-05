use std::cell::{Cell, RefCell};
use std::rc::Rc;

use indexmap::IndexMap;
use once_cell::sync::Lazy;
use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use vocab::crops::field_word;
use vocab::shapes::{Shape, SpaceMode};
use vocab::site::TerrainMode;
use vocab::{BuildLocation, DigLocation, ExecutorEvent, ItemSelection, Stance, StepKind, Task, TaskBlockReason, TaskReport, Work};

use crate::js::{self, Clock};

/** The name of a chat line said without the LLM: a key of `DEFAULT_LINES` in the TypeScript, and of `progress_lines` in a profile. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LineKey {
    Mine,
    Hunt,
    Craft,
    Smelt,
    /** What {for} stands for when the step is not the thing asked for itself; nothing otherwise. */
    For,
    /** A task of a request that came to several, as it starts; the first one is announced by the reply. */
    Next,
    Exploring,
    Digging,
    Building,
    Lighting,
    Filling,
    Interrupted,
    Sheltering,
    Withdrawing,
    Resumed,
    Heading,
    Done,
    Blocked,
    Refused,
    /** What is said when the seed gave an estimate, not a sure thing: {why} is the reason, in a sentence. */
    Uncertain,
}

impl LineKey {
    pub const ALL: &'static [LineKey] = &[
        LineKey::Mine,
        LineKey::Hunt,
        LineKey::Craft,
        LineKey::Smelt,
        LineKey::For,
        LineKey::Next,
        LineKey::Exploring,
        LineKey::Digging,
        LineKey::Building,
        LineKey::Lighting,
        LineKey::Filling,
        LineKey::Interrupted,
        LineKey::Sheltering,
        LineKey::Withdrawing,
        LineKey::Resumed,
        LineKey::Heading,
        LineKey::Done,
        LineKey::Blocked,
        LineKey::Refused,
        LineKey::Uncertain,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            LineKey::Mine => "mine",
            LineKey::Hunt => "hunt",
            LineKey::Craft => "craft",
            LineKey::Smelt => "smelt",
            LineKey::For => "for",
            LineKey::Next => "next",
            LineKey::Exploring => "exploring",
            LineKey::Digging => "digging",
            LineKey::Building => "building",
            LineKey::Lighting => "lighting",
            LineKey::Filling => "filling",
            LineKey::Interrupted => "interrupted",
            LineKey::Sheltering => "sheltering",
            LineKey::Withdrawing => "withdrawing",
            LineKey::Resumed => "resumed",
            LineKey::Heading => "heading",
            LineKey::Done => "done",
            LineKey::Blocked => "blocked",
            LineKey::Refused => "refused",
            LineKey::Uncertain => "uncertain",
        }
    }

    /** The key a word of a profile names, `None` for a word that names no line. */
    pub fn parse(word: &str) -> Option<LineKey> {
        LineKey::ALL.iter().copied().find(|key| key.as_str() == word)
    }
}

/** Chat lines said without the LLM. Each can be overridden in the profile under `progress_lines`. */
pub const fn default_line(key: LineKey) -> &'static str {
    match key {
        LineKey::Mine => "Getting {item}{for}.",
        LineKey::Hunt => "Hunting for {item}{for}.",
        LineKey::Craft => "Crafting {item}{for}.",
        LineKey::Smelt => "Smelting {item}{for}.",
        LineKey::For => " for {goal}",
        LineKey::Next => "Now: {task} ({nth} of {of}).",
        LineKey::Exploring => "Nothing around here, I am looking further.",
        LineKey::Digging => "Digging, {count} blocks to go.",
        LineKey::Building => "Building, {count} blocks to go.",
        LineKey::Lighting => "Placing {count} torches.",
        LineKey::Filling => "Filling in, {count} blocks to go.",
        LineKey::Interrupted => "Hold on, something came up.",
        LineKey::Sheltering => "Monsters I cannot take on: I am digging in until they are gone.",
        LineKey::Withdrawing => "Monsters I cannot take on, and nowhere to dig in here: I am leaving through the portal.",
        LineKey::Resumed => "Back to it.",
        LineKey::Heading => "The nearest {place} is about {away} blocks {way}: a long way, but that is where to look, so I am going.",
        LineKey::Done => "Done: {task}.",
        LineKey::Blocked => "I could not finish ({task}): {reason}.",
        LineKey::Refused => "I cannot do that.",
        LineKey::Uncertain => "Careful, this one is only an estimate: {why}.",
    }
}

/** `Partial<Record<LineKey, string>>`: the lines a profile says its own way. */
pub type ProgressLines = IndexMap<LineKey, String>;

const fn reason_line(reason: TaskBlockReason) -> &'static str {
    match reason {
        TaskBlockReason::Unsupported => "there is no way to craft, mine, hunt or smelt {subject}",
        TaskBlockReason::UnknownItem => "{subject} is not an item",
        TaskBlockReason::NotFound => "no {subject} found after exploring around",
        TaskBlockReason::NotReady => "the {subject} is sown and still growing; there is nothing I can do about it for now",
        TaskBlockReason::NotSown => "no {subject} is growing around here; a field of it has to be sown first, then it takes time to grow",
        TaskBlockReason::Scarce => "getting {subject} means a long search far from here, which I am not good at yet: it can take long and find nothing. The player has to say whether to go looking anyway",
        TaskBlockReason::Beyond => "there is no way for me to get {subject}",
        TaskBlockReason::NoPair => "breeding takes two grown {subject}, and there are not two around",
        TaskBlockReason::Resting => "the {subject} would not breed: they did a few minutes ago, or are still too young; there is nothing I can do about it for now",
        TaskBlockReason::StepFailed => "getting {subject} kept failing",
        TaskBlockReason::NoChest => "there is no chest nearby",
        TaskBlockReason::ChestFull => "the nearby chests are full",
        TaskBlockReason::ChestGone => "the chest I counted on is not there any more",
        TaskBlockReason::NotInChest => "there is no {subject} in that chest",
        TaskBlockReason::NoneBySeed => "the seed shows no {subject} anywhere near here",
        TaskBlockReason::Reserved => "I was told not to take {subject} out of that chest",
        TaskBlockReason::PlayerNotFound => "{subject} is not in sight",
        TaskBlockReason::MissingBlocks => "I am {subject} blocks short",
        TaskBlockReason::NoRoom => "I have not dug a room yet",
        TaskBlockReason::TooBright => "it is too bright here: mushrooms only hold in the dark (a cave, a room with no torch close by) or on podzol or mycelium",
        TaskBlockReason::NoSpace => "I am out in the open, I see no enclosed space to work on here",
        TaskBlockReason::NoGround => "there is no ground to put {subject} on around here, it is water every way; it has to be asked for from dry land",
        TaskBlockReason::OpenGround => "the room would come out in the open there, the ground does not cover it",
        TaskBlockReason::TooBig => "that is more blocks than I take on at once",
        TaskBlockReason::Hazard => "I hit water or lava and stopped digging",
        TaskBlockReason::Unsafe => "going on meant digging the ground from under my own feet, with nowhere to step aside",
        TaskBlockReason::NotReceived => "I tossed the {subject} on the ground near you but you did not pick it up",
        TaskBlockReason::Unreachable => "could not reach {subject}",
        TaskBlockReason::NothingToGive => "no {subject} in the inventory",
        TaskBlockReason::UnknownPlace => "the place {subject} is not known",
    }
}

fn readable(name: &str) -> String {
    name.replace('_', " ")
}

// `\w` of JavaScript: the letters of ASCII, the digits and the underscore.
static HOLE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\{([A-Za-z0-9_]+)\}").expect("the pattern of a hole"));

fn fill(template: &str, values: &[(&str, &str)]) -> String {
    HOLE.replace_all(template, |found: &Captures<'_>| values.iter().find(|(key, _)| *key == &found[1]).map_or(&found[0], |(_, value)| *value).to_string()).into_owned()
}

/** What ends a line for the `.` of a JavaScript regular expression. */
fn ends_line(character: char) -> bool {
    matches!(character, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

fn items_label(items: &[String]) -> String {
    let first = items.first().map_or("nothing", String::as_str);
    // A group (any log, any planks) reads better by its family name.
    if items.len() > 1 {
        // first.replace(/^.*_/, 'any ')
        let line = first.find(ends_line).unwrap_or(first.len());
        if let Some(underscore) = first[..line].rfind('_') {
            return format!("any {}", &first[underscore + 1..]);
        }
    }
    first.to_string()
}

fn selection_label(items: &ItemSelection) -> String {
    match items {
        ItemSelection::All => "everything".to_string(),
        ItemSelection::Items(items) => items_label(items),
    }
}

/** `${count ?? word}`. */
fn count_or(count: Option<i64>, word: &str) -> String {
    count.map_or_else(|| word.to_string(), |count| count.to_string())
}

/** `${text}` of something that may be null. */
fn or_null(text: Option<&str>) -> &str {
    text.unwrap_or("null")
}

/** What JavaScript takes for true in a string: one that is there and not empty. */
fn said(text: &Option<String>) -> Option<&str> {
    text.as_deref().filter(|text| !text.is_empty())
}

pub fn describe_task(task: &Task) -> String {
    match &task.work {
        Work::Obtain(obtain) => match obtain.trees.filter(|trees| *trees != 0) {
            Some(trees) => format!("fell {trees} tree{} and sow {} back", if trees > 1 { "s" } else { "" }, if trees > 1 { "them" } else { "it" }),
            None => format!("obtain {} {}", obtain.count, items_label(&obtain.items)),
        },
        Work::Give(give) => format!("give {} {} to {}", count_or(give.count, "all"), selection_label(&give.items), give.player),
        Work::Store(store) => {
            let into = match store.into.as_deref() {
                None => "a chest".to_string(),
                Some("ender") => "the ender chest".to_string(),
                Some("player") => "the chest at your side".to_string(),
                Some(place) => format!("the chest at {place}"),
            };
            format!("store {} {} in {into}", count_or(store.count, "all"), selection_label(&store.items))
        }
        Work::Come(come) => format!("come to {}", come.player),
        Work::Goto(goto) => format!("go to {}", goto.place),
        Work::Travel(travel) => format!("go to {} through a portal", readable(&travel.dimension)),
        Work::Mark(mark) => format!("remember this place as {}", mark.place),
        Work::Locate(locate) => {
            let then = match locate.y {
                Some(y) => format!(" and go there, down to y {y}"),
                None if locate.go => " and go there".to_string(),
                None => String::new(),
            };
            format!("find the nearest {} from the seed{then}", readable(&locate.what))
        }
        Work::Take(take) => {
            let what = match &take.items {
                None => "look into".to_string(),
                Some(items) => format!("take {} {} out of", count_or(take.count, "all the"), items_label(items)),
            };
            let chest = match take.place.as_deref() {
                None => "the nearest chest".to_string(),
                Some("ender") => "the ender chest".to_string(),
                Some("player") => "the chest at your side".to_string(),
                Some(place) => format!("the chest at {place}"),
            };
            format!("{what} {chest}")
        }
        Work::Reserve(reserve) => {
            let chests = match reserve.place.as_deref() {
                None => "any chest".to_string(),
                Some("player") => "the chest at your side".to_string(),
                Some(place) => format!("the chests around {place}"),
            };
            format!("{} taking {} out of {chests}", if reserve.allowed { "allow" } else { "forbid" }, reserve.item.as_deref().unwrap_or("anything"))
        }
        Work::Explore => "explore".to_string(),
        Work::Breed(breed) => format!("breed {} pair(s) of {}", breed.pairs, breed.mob),
        Work::Herd(herd) => format!("lead {} {} to {}", herd.count, herd.mob, herd.place),
        Work::Search(search) => format!("go far looking for {} {}", search.count, items_label(&search.items)),
        Work::Recover(recover) => format!("go back for what was dropped at x:{} y:{} z:{}", recover.at.x, recover.at.y, recover.at.z),
        Work::Build(build) => {
            if let Some(terrain) = build.terrain {
                return if terrain == TerrainMode::Level { "level the ground for what comes next" } else { "clear the ground for what comes next" }.to_string();
            }
            let block = said(&build.block);
            let what = match &build.shape {
                Shape::Space { mode: SpaceMode::Light } => "light the space with torches".to_string(),
                Shape::Space { .. } => format!("fill the space in{}", block.map(|block| format!(" with {block}")).unwrap_or_default()),
                Shape::Hole { width, length, depth } => format!("dig a {width}x{length} hole {depth} deep"),
                // What a pattern builds is said by its name: a count of boxes tells nobody what it is.
                Shape::Boxes { boxes } => match task.purpose.as_ref().and_then(|purpose| said(&purpose.pattern).map(|pattern| purpose.part.as_deref().unwrap_or(pattern))) {
                    Some(part) => format!("build the {}", readable(part)),
                    None => format!("build {} box(es) of blocks", boxes.len()),
                },
                Shape::Frame { width, height } => format!("build a {width}x{height} frame of {}", or_null(build.block.as_deref())),
                Shape::Single => format!("place one {}", or_null(build.block.as_deref())),
                shape => format!("build a {} {}", block.map_or_else(|| or_null(build.block.as_deref()).to_string(), field_word), shape.kind()),
            };
            let spot = match &build.r#where {
                BuildLocation::Here => String::new(),
                BuildLocation::Room => " in the room".to_string(),
                BuildLocation::Player { player } => format!(" where {player} stands"),
                BuildLocation::Place { place } => format!(" at {place}"),
                BuildLocation::Block { blocks } => format!(" next to the nearest {}", items_label(blocks)),
            };
            what + &spot
        }
        Work::Script(script) => script.label.clone(),
        Work::Fill(fill) => format!("fill the room back in{}", fill.materials.as_ref().map(|materials| format!(" with {}", items_label(materials))).unwrap_or_default()),
        Work::Dig(dig) => {
            let room = &dig.room;
            let spot = match &dig.r#where {
                DigLocation::Here => String::new(),
                DigLocation::Player { player } => format!(" where {player} stands"),
                DigLocation::Place { place } => format!(" at {place}"),
                DigLocation::Block { blocks } => format!(" next to the nearest {}", items_label(blocks)),
            };
            let heading = dig.direction.map(|direction| format!(", heading {direction}")).unwrap_or_default();
            let down = if room.depth > 0 { format!(" {} blocks down", room.depth) } else { String::new() };
            format!("dig a {}x{}x{} room{down}{spot}{heading}", room.width, room.length, room.height)
        }
    }
}

/**
 * What a task is after, in a few words, for a step that works towards it ("getting iron ore for
 * the iron sword"). Null when the task has no such thing to name.
 */
pub fn goal_of(task: &Task) -> Option<String> {
    let pattern = task.purpose.as_ref().and_then(|purpose| said(&purpose.pattern).map(|pattern| purpose.part.as_deref().unwrap_or(pattern)));
    match (&task.work, pattern) {
        (Work::Obtain(obtain), _) if obtain.trees.is_none_or(|trees| trees == 0) => Some(format!("the {}", readable(&items_label(&obtain.items)))),
        (Work::Obtain(_), _) => None,
        (_, Some(part)) => Some(format!("the {}", readable(part))),
        (Work::Build(build), None) => match (said(&build.block), &build.shape) {
            (None, _) | (_, Shape::Space { .. }) => None,
            (Some(block), Shape::Single) => Some(format!("the {}", readable(block))),
            (Some(_), shape) => Some(format!("the {}", readable(shape.kind()))),
        },
        _ => None,
    }
}

/** The request a task belongs to, when it is known: the pattern called, the player's words, which task of how many. */
pub fn describe_purpose(task: &Task) -> String {
    let Some(purpose) = &task.purpose else { return String::new() };
    let nth = purpose.nth.filter(|nth| *nth != 0);
    let of = purpose.of.filter(|of| *of > 1);
    let parts = [
        said(&purpose.pattern).map(|pattern| format!("part of the pattern \"{pattern}\"")),
        nth.zip(of).map(|(nth, of)| format!("task {nth} of {of}")),
        said(&purpose.asked).map(|asked| format!("asked by {}: \"{asked}\"", purpose.by.as_deref().unwrap_or("the player"))),
    ];
    parts.into_iter().flatten().collect::<Vec<_>>().join(", ")
}

/**
 * What the engine is at inside the task it runs, read off its own events. Not saved: after a
 * restart the next step of the engine says it again.
 */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Activity {
    /** The task it is about, as `describe_task` says it, and when it started. */
    pub task: String,
    pub since: i64,
    /** The gesture under way, in words. */
    pub doing: Option<String>,
    /** The first steps of the plan, and how many there are in all. */
    pub ahead: Option<String>,
    pub steps: Option<i64>,
    /** Set while something else holds the bot up (a monster, a shelter). */
    pub held: Option<String>,
}

const fn step_words(kind: StepKind) -> &'static str {
    match kind {
        StepKind::Mine => "getting",
        StepKind::Hunt => "hunting for",
        StepKind::Craft => "crafting",
        StepKind::Smelt => "smelting",
    }
}

/** How much of a plan is said: the model needs what comes next, not forty blocks one by one. */
const STEPS_SHOWN: usize = 4;

// / \(.*\)$/, the `.` of JavaScript.
static HELD_NOW: Lazy<Regex> = Lazy::new(|| Regex::new(r" \([^\n\r\x{2028}\x{2029}]*\)$").expect("the pattern of what is held"));

/** The activity after an event of the engine; null when no task runs. */
pub fn activity_after(activity: Option<Activity>, event: &ExecutorEvent, now: i64) -> Option<Activity> {
    if let ExecutorEvent::TaskStarted { task } = event {
        let task = describe_task(task);
        // Said again each time the engine comes back to the same task: it did not start over.
        return match activity {
            Some(activity) if activity.task == task => Some(activity),
            _ => Some(Activity { task, since: now, doing: None, ahead: None, steps: None, held: None }),
        };
    }
    if matches!(event, ExecutorEvent::TaskFinished { .. } | ExecutorEvent::QueueEmpty) {
        return None;
    }
    let activity = activity?;
    Some(match event {
        ExecutorEvent::Plan { outline, steps } => {
            // The same step many times over (a wall, block by block) is said once.
            let mut said: Vec<&str> = outline.split(" > ").collect();
            said.dedup();
            said.truncate(STEPS_SHOWN);
            Activity { ahead: Some(said.join(" > ")), steps: Some(*steps), ..activity }
        }
        ExecutorEvent::StepStarted { step } => Activity { doing: Some(format!("{} {} {}", step_words(step.kind), step.count, readable(&step.item))), ..activity },
        ExecutorEvent::Progress { item, have } => match &activity.doing {
            Some(doing) if doing.contains(&readable(item)) => Activity { doing: Some(format!("{} ({have} held now)", HELD_NOW.replace(doing, ""))), ..activity },
            _ => activity,
        },
        ExecutorEvent::Exploring { search_for } => Activity { doing: Some(format!("looking further away for {}", readable(search_for.first().map_or("it", String::as_str)))), ..activity },
        ExecutorEvent::Digging { remaining } => Activity { doing: Some(format!("digging, {remaining} blocks to go")), ..activity },
        ExecutorEvent::Building { remaining } => Activity { doing: Some(format!("building, {remaining} blocks to go")), ..activity },
        ExecutorEvent::Lighting { remaining } => Activity { doing: Some(format!("lighting, {remaining} blocks to go")), ..activity },
        ExecutorEvent::Filling { remaining } => Activity { doing: Some(format!("filling, {remaining} blocks to go")), ..activity },
        ExecutorEvent::Sheltering { .. } => Activity { held: Some("dug in until the monsters around are gone".to_string()), ..activity },
        ExecutorEvent::Withdrawing { .. } => Activity { held: Some("leaving through the portal, away from monsters".to_string()), ..activity },
        ExecutorEvent::Interrupted { .. } => Activity { held: Some("dealing with something that came up".to_string()), ..activity },
        ExecutorEvent::Resumed => Activity { held: None, ..activity },
        ExecutorEvent::Heading { what, .. } => Activity { doing: Some(format!("walking to the nearest {}, to search there", readable(what))), ..activity },
        ExecutorEvent::ChestOpened { .. } | ExecutorEvent::Located { .. } | ExecutorEvent::TaskStarted { .. } | ExecutorEvent::TaskFinished { .. } | ExecutorEvent::QueueEmpty => activity,
    })
}

/** The activity as the model reads it, after the task it is about. Empty when nothing is known yet. */
pub fn describe_activity(activity: Option<&Activity>, task: &Task, now: i64) -> String {
    let Some(activity) = activity.filter(|activity| activity.task == describe_task(task)) else { return String::new() };
    let minutes = (now - activity.since).div_euclid(60_000);
    let all = activity.steps.unwrap_or(0);
    [
        if minutes >= 1 { format!(" Started {minutes} min ago.") } else { String::new() },
        said(&activity.held).map(|held| format!(" On hold: {held}.")).unwrap_or_default(),
        said(&activity.doing).map(|doing| format!(" Right now: {doing}.")).unwrap_or_default(),
        said(&activity.ahead).map(|ahead| format!(" Steps ahead: {ahead}{}.", if all > STEPS_SHOWN as i64 { format!(" ({all} in all)") } else { String::new() })).unwrap_or_default(),
    ]
    .concat()
}

pub fn describe_stance(stance: &Stance) -> String {
    match stance {
        Stance::Follow { player } => format!("follow {player}"),
        Stance::Guard { player } => format!("guard {player}"),
        Stance::Free => "free".to_string(),
        Stance::Stay => "stay".to_string(),
    }
}

/** Why a task is blocked, in words: the `reason` and the `subject` of its report. */
pub fn describe_reason(reason: TaskBlockReason, subject: &str) -> String {
    fill(reason_line(reason), &[("subject", &readable(subject))])
}

fn tasks_list(tasks: &[Task]) -> String {
    tasks.iter().map(describe_task).collect::<Vec<_>>().join("; ")
}

/** A report as the LLM reads it, in the conversation history. */
pub fn describe_report(report: &TaskReport, dropped: &[Task]) -> String {
    let (task, reason, subject, detail) = match report {
        TaskReport::Done { task } => {
            // Nothing was dark: say so, or the player is told of torches that were never put down.
            if let Work::Build(build) = &task.work {
                if matches!(build.shape, Shape::Space { mode: SpaceMode::Light }) && build.cells.as_ref().is_some_and(Vec::is_empty) {
                    return format!("TASK DONE: {}: it was lit already, no torch was needed.", describe_task(task));
                }
            }
            return format!("TASK DONE: {}.", describe_task(task));
        }
        TaskReport::Blocked { task, reason, subject, detail } => (task, *reason, subject, detail),
    };
    // Not a failure: there is simply nothing to do until it has grown.
    if matches!(reason, TaskBlockReason::NotReady | TaskBlockReason::Resting) {
        let waiting = format!("TASK WAITING: {}. {}. Nothing went wrong: tell the player to ask again later.", describe_task(task), describe_reason(reason, subject));
        return if dropped.is_empty() { waiting } else { format!("{waiting} Left for later with it: {}.", tasks_list(dropped)) };
    }
    let mut text = format!("TASK BLOCKED: {}. Reason: {}.", describe_task(task), describe_reason(reason, subject));
    let detail = js::trim(detail);
    if !detail.is_empty() {
        let lines: Vec<&str> = detail.split('\n').collect();
        text += &format!(" Last attempt: {}", lines[lines.len().saturating_sub(2)..].join(" "));
    }
    if !dropped.is_empty() {
        text += &format!(" Abandoned with it: {}.", tasks_list(dropped));
    }
    text
}

pub struct ProgressOptions {
    pub lines: Option<ProgressLines>,
    pub say: Box<dyn Fn(&str)>,
    /** 20 s when left out. */
    pub min_interval_ms: Option<i64>,
    /** `js::now` when left out. */
    pub now: Option<Clock>,
}

/** Turns executor events into occasional chat lines, so the player is never left guessing. */
pub struct Progress {
    lines: ProgressLines,
    say: Box<dyn Fn(&str)>,
    min_interval_ms: i64,
    now: Clock,
    /** `None` until something is said: the `-Infinity` of the TypeScript. */
    last_spoke_at: Cell<Option<i64>>,
    /** The task under way: what a step is said to be for. */
    task: RefCell<Option<Task>>,
}

impl Progress {
    pub fn new(options: ProgressOptions) -> Self {
        Progress {
            lines: options.lines.unwrap_or_default(),
            say: options.say,
            min_interval_ms: options.min_interval_ms.unwrap_or(20_000),
            now: options.now.unwrap_or_else(|| Rc::new(js::now)),
            last_spoke_at: Cell::new(None),
            task: RefCell::new(None),
        }
    }

    /** Call when anything was just said in chat, so progress lines do not pile on top of it. */
    pub fn touch(&self) {
        self.last_spoke_at.set(Some((self.now)()));
    }

    pub fn line(&self, key: LineKey, values: &[(&str, &str)]) -> String {
        fill(self.lines.get(&key).map_or(default_line(key), String::as_str), values)
    }

    /** The line for a finished task, used when the LLM is not there to phrase it. */
    pub fn report_line(&self, report: &TaskReport) -> String {
        let task = describe_task(report.task());
        match report {
            TaskReport::Done { .. } => self.line(LineKey::Done, &[("task", &task)]),
            TaskReport::Blocked { reason, subject, .. } => self.line(LineKey::Blocked, &[("task", &task), ("reason", &describe_reason(*reason, subject))]),
        }
    }

    pub fn on_event(&self, event: &ExecutorEvent) {
        let message = match event {
            ExecutorEvent::TaskStarted { task } => {
                // The engine says it again each time it comes back to the same task: once is enough.
                let described = describe_task(task);
                let same = self.task.borrow().as_ref().is_some_and(|before| describe_task(before) == described);
                *self.task.borrow_mut() = Some(task.clone());
                let nth = task.purpose.as_ref().and_then(|purpose| purpose.nth).filter(|nth| *nth != 0);
                let of = task.purpose.as_ref().and_then(|purpose| purpose.of).filter(|of| *of != 0);
                match nth.zip(of) {
                    Some((nth, of)) if !same && nth != 1 => self.line(LineKey::Next, &[("task", &described), ("nth", &nth.to_string()), ("of", &of.to_string())]),
                    _ => return,
                }
            }
            ExecutorEvent::TaskFinished { .. } => {
                *self.task.borrow_mut() = None;
                return;
            }
            ExecutorEvent::StepStarted { step } => {
                // What the step is for, unless it is the very thing asked for.
                let (goal, own) = match self.task.borrow().as_ref() {
                    Some(task) => (goal_of(task), matches!(&task.work, Work::Obtain(obtain) if obtain.items.contains(&step.item))),
                    None => (None, false),
                };
                let what_for = match goal {
                    Some(goal) if !own => self.line(LineKey::For, &[("goal", &goal)]),
                    _ => String::new(),
                };
                let key = match step.kind {
                    StepKind::Mine => LineKey::Mine,
                    StepKind::Hunt => LineKey::Hunt,
                    StepKind::Craft => LineKey::Craft,
                    StepKind::Smelt => LineKey::Smelt,
                };
                self.line(key, &[("item", &readable(&step.item)), ("for", &what_for)])
            }
            ExecutorEvent::Exploring { .. } => self.line(LineKey::Exploring, &[]),
            ExecutorEvent::Heading { what, away, way, .. } => {
                // Said whatever was said a moment ago: it is the warning that this is a long way.
                self.touch();
                (self.say)(&self.line(LineKey::Heading, &[("place", &readable(what)), ("away", &away.to_string()), ("way", &format!("to the {way}"))]));
                return;
            }
            ExecutorEvent::Digging { remaining } => self.line(LineKey::Digging, &[("count", &remaining.to_string())]),
            ExecutorEvent::Building { remaining } => self.line(LineKey::Building, &[("count", &remaining.to_string())]),
            ExecutorEvent::Lighting { remaining } => self.line(LineKey::Lighting, &[("count", &remaining.to_string())]),
            ExecutorEvent::Filling { remaining } => self.line(LineKey::Filling, &[("count", &remaining.to_string())]),
            ExecutorEvent::Interrupted { .. } => self.line(LineKey::Interrupted, &[]),
            ExecutorEvent::Sheltering { .. } => self.line(LineKey::Sheltering, &[]),
            ExecutorEvent::Withdrawing { .. } => self.line(LineKey::Withdrawing, &[]),
            ExecutorEvent::Resumed => self.line(LineKey::Resumed, &[]),
            ExecutorEvent::Located { spot } => {
                // Never held back by the pace of the other lines: what is not certain is said, whatever was said a moment ago.
                if let Some(estimate) = said(&spot.estimate) {
                    self.touch();
                    (self.say)(&self.line(LineKey::Uncertain, &[("why", estimate)]));
                }
                return;
            }
            ExecutorEvent::Plan { .. } | ExecutorEvent::Progress { .. } | ExecutorEvent::ChestOpened { .. } | ExecutorEvent::QueueEmpty => return,
        };
        if js::trim(&message).is_empty() || self.last_spoke_at.get().is_some_and(|last| (self.now)() - last < self.min_interval_ms) {
            return;
        }
        self.touch();
        (self.say)(&message);
    }
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;
    use vocab::{BuildTask, GiveTask, ObtainTask, Purpose, SeedSpot, StepInfo};

    use super::*;

    fn asked(nth: i64) -> Option<Purpose> {
        Some(Purpose { asked: Some("make me an iron sword".to_string()), by: Some("louis".to_string()), nth: Some(nth), of: Some(2), ..Purpose::default() })
    }

    fn sword() -> Task {
        Task::from(ObtainTask { items: vec!["iron_sword".to_string()], count: 1, trees: None, felled: None, stumps: None }).with_purpose(asked(1))
    }

    fn give() -> Task {
        Task::from(GiveTask { items: vec!["iron_sword".to_string()].into(), count: Some(1), player: "louis".to_string() }).with_purpose(asked(2))
    }

    fn after(events: &[ExecutorEvent], now: i64) -> Option<Activity> {
        events.iter().fold(None, |activity, event| activity_after(activity, event, now))
    }

    fn step(kind: StepKind, item: &str, count: i64) -> ExecutorEvent {
        ExecutorEvent::StepStarted { step: StepInfo { kind, item: item.to_string(), count } }
    }

    fn started(task: Task) -> ExecutorEvent {
        ExecutorEvent::TaskStarted { task }
    }

    /** A `Progress` and what it said. */
    fn listened(lines: Option<ProgressLines>, min_interval_ms: Option<i64>, now: Option<Clock>) -> (Progress, Rc<RefCell<Vec<String>>>) {
        let said: Rc<RefCell<Vec<String>>> = Rc::default();
        let heard = said.clone();
        (Progress::new(ProgressOptions { lines, say: Box::new(move |message| heard.borrow_mut().push(message.to_string())), min_interval_ms, now }), said)
    }

    #[test]
    fn the_goal_of_a_task_the_pattern_it_is_part_of_its_rank_in_the_request_the_words_that_asked_for_it() {
        assert_eq!(describe_purpose(&sword()), "task 1 of 2, asked by louis: \"make me an iron sword\"");
        let part = Purpose { pattern: Some("paddock".to_string()), part: Some("pen".to_string()), asked: Some("a home for my cows".to_string()), by: Some("louis".to_string()), nth: Some(1), of: Some(1) };
        assert_eq!(describe_purpose(&Task::new(Work::Explore).with_purpose(Some(part))), "part of the pattern \"paddock\", asked by louis: \"a home for my cows\"");
        // A task nobody asked for in words (a debug command, the trip back after a death) has none.
        assert_eq!(describe_purpose(&Task::new(Work::Explore)), "");
    }

    #[test]
    fn the_step_of_a_task_what_the_engine_is_at_read_off_its_events() {
        let mining = after(
            &[
                started(sword()),
                ExecutorEvent::Plan { outline: "mine iron_ore x1 > mine iron_ore x1 > smelt iron_ingot x2 > craft stick x1 > craft iron_sword x1 > give".to_string(), steps: 6 },
                step(StepKind::Mine, "raw_iron", 2),
                ExecutorEvent::Progress { item: "raw_iron".to_string(), have: 1 },
            ],
            0,
        );
        assert_eq!(
            describe_activity(mining.as_ref(), &sword(), 3 * 60_000),
            " Started 3 min ago. Right now: getting 2 raw iron (1 held now). Steps ahead: mine iron_ore x1 > smelt iron_ingot x2 > craft stick x1 > craft iron_sword x1 (6 in all)."
        );
        // Coming back to the same task is not starting it over; what holds the bot up is said until it is over.
        let held = activity_after(activity_after(mining.clone(), &ExecutorEvent::Interrupted { why: None }, 0), &started(sword()), 9);
        assert!(describe_activity(held.as_ref(), &sword(), 0).starts_with(" On hold: dealing with something that came up. Right now: getting 2 raw iron"));
        assert!(!describe_activity(activity_after(held, &ExecutorEvent::Resumed, 0).as_ref(), &sword(), 0).contains("On hold"));
        // What is known of one task says nothing of the next.
        assert_eq!(describe_activity(mining.as_ref(), &give(), 0), "");
        assert_eq!(after(&[started(sword()), ExecutorEvent::TaskFinished { report: TaskReport::Done { task: sword() }, dropped: vec![] }], 0), None);
        assert_eq!(describe_activity(after(&[started(give()), ExecutorEvent::Building { remaining: 12 }], 0).as_ref(), &give(), 0), " Right now: building, 12 blocks to go.");
    }

    #[test]
    fn what_is_said_along_the_way_a_step_says_what_it_is_for_a_later_task_of_a_request_says_which_it_is() {
        let (progress, said) = listened(None, Some(0), None);
        progress.on_event(&started(sword()));
        progress.on_event(&step(StepKind::Mine, "raw_iron", 2));
        // The thing asked for itself is not "for" anything.
        progress.on_event(&step(StepKind::Craft, "iron_sword", 1));
        progress.on_event(&ExecutorEvent::TaskFinished { report: TaskReport::Done { task: sword() }, dropped: vec![] });
        progress.on_event(&started(give()));
        progress.on_event(&started(give()));
        let pen = Task::from(BuildTask { shape: Shape::Boxes { boxes: vec![] }, block: None, r#where: BuildLocation::Here, direction: None, cells: None, marks: None, site: None, terrain: None })
            .with_purpose(Some(Purpose { pattern: Some("paddock".to_string()), part: Some("pen".to_string()), ..Purpose::default() }));
        progress.on_event(&started(pen.clone()));
        progress.on_event(&step(StepKind::Craft, "oak_fence", 3));
        assert_eq!(describe_task(&pen), "build the pen");
        assert_eq!(*said.borrow(), ["Getting raw iron for the iron sword.", "Crafting iron sword.", "Now: give 1 iron_sword to louis (2 of 2).", "Crafting oak fence for the pen."]);
        // A profile whose lines were written before {for} existed says them as it always did.
        let (old, plain) = listened(Some(ProgressLines::from([(LineKey::Mine, "Je cherche {item}.".to_string())])), Some(0), None);
        old.on_event(&started(sword()));
        old.on_event(&step(StepKind::Mine, "raw_iron", 2));
        assert_eq!(*plain.borrow(), ["Je cherche raw iron."]);
    }

    #[test]
    fn an_estimate_is_said_at_once_whatever_was_said_a_moment_ago() {
        let (progress, said) = listened(None, None, Some(Rc::new(|| 1_000_000)));
        progress.touch();
        let spot = |kind: &str, y: Option<i64>, estimate: Option<&str>| SeedSpot { kind: kind.to_string(), x: 1, z: 2, y, dimension: "overworld".to_string(), away: 30, estimate: estimate.map(str::to_string) };
        progress.on_event(&ExecutorEvent::Located { spot: spot("dungeon", Some(-40), Some("it may not be there")) });
        assert_eq!(*said.borrow(), ["Careful, this one is only an estimate: it may not be there."]);
        // What is certain is not said anything of.
        progress.on_event(&ExecutorEvent::Located { spot: spot("village", None, None) });
        assert_eq!(said.borrow().len(), 1);
    }

    #[derive(Deserialize)]
    struct Described {
        task: Task,
        text: String,
        goal: Option<String>,
        purpose: String,
        done: String,
        blocked: String,
        waiting: String,
        line: String,
    }

    // Not in the TypeScript: every kind of task, said by progress.ts (node, `fixtures/progress.mjs`)
    // and said here, word for word. The names are French where a player gives them.
    #[test]
    fn every_task_is_said_in_the_words_of_the_typescript() {
        let described: Vec<Described> = serde_json::from_str(include_str!("../fixtures/progress.json")).unwrap();
        assert!(described.len() > 40);
        let (progress, _) = listened(None, None, None);
        for Described { task, text, goal, purpose, done, blocked, waiting, line } in described {
            assert_eq!(describe_task(&task), text);
            assert_eq!(goal_of(&task), goal, "{text}");
            assert_eq!(describe_purpose(&task), purpose, "{text}");
            let dropped = [sword(), give()];
            assert_eq!(describe_report(&TaskReport::Done { task: task.clone() }, &dropped), done);
            let report = TaskReport::Blocked { task: task.clone(), reason: TaskBlockReason::StepFailed, subject: "oak_log".to_string(), detail: " un\ndeux\ntrois \n".to_string() };
            assert_eq!(describe_report(&report, &dropped), blocked);
            assert_eq!(progress.report_line(&report), line);
            let report = TaskReport::Blocked { task, reason: TaskBlockReason::NotReady, subject: "wheat".to_string(), detail: String::new() };
            assert_eq!(describe_report(&report, &dropped), waiting);
        }
    }

    #[test]
    fn every_reason_and_every_line_is_that_of_the_typescript() {
        let words: IndexMap<String, IndexMap<String, String>> = serde_json::from_str(include_str!("../fixtures/progress_words.json")).unwrap();
        assert_eq!(words["lines"].keys().map(String::as_str).collect::<Vec<_>>(), LineKey::ALL.iter().map(|key| key.as_str()).collect::<Vec<_>>());
        for key in LineKey::ALL {
            assert_eq!(default_line(*key), words["lines"][key.as_str()]);
            assert_eq!(LineKey::parse(key.as_str()), Some(*key));
            assert_eq!(serde_json::to_string(key).unwrap(), format!("\"{}\"", key.as_str()));
        }
        assert_eq!(words["reasons"].len(), TaskBlockReason::ALL.len());
        for reason in TaskBlockReason::ALL {
            assert_eq!(describe_reason(*reason, "pierre_taillée"), words["reasons"][reason.as_str()]);
        }
        assert_eq!(describe_stance(&Stance::Follow { player: "louis".to_string() }), "follow louis");
        assert_eq!(describe_stance(&Stance::Stay), "stay");
        // A hole no value fills is left as it is written.
        assert_eq!(fill("{a} {b} {é}", &[("a", "1")]), "1 {b} {é}");
    }
}
