// Port of companion.test.ts, on the engine's fake game. The tests of the lower layers that need
// the companion loop come last (defense.test.ts, patterns.test.ts).
use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::rc::Rc;

use anyhow::anyhow;
use async_trait::async_trait;
use engine::engine::harness::{local, no_wait, wait};
use engine::fake_game::{shared_data, FakeGame};
use futures::future::FutureExt;
use indexmap::IndexMap;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use tasks::patterns::library::{default_library, load_library};
use tasks::patterns::schema::Pattern;
use tasks::validate::{validate_turn, ValidationContext};
use tokio_util::sync::CancellationToken;
use vocab::{ExecutorEvent, Places, Position, Purpose, Task};

use super::*;
use crate::brain::TokenLogprob;
use crate::memory::MemoryOptions;
use crate::wiki::{Excerpt, WikiRequest};

/// A turn as the model writes it: `partial` over the turn that does nothing.
fn turn(partial: Value) -> Answer {
    let mut whole = json!({ "queue": "keep", "tasks": [], "stance": "keep", "remember": [], "reply": "" });
    for (field, value) in partial.as_object().expect("a turn is an object") {
        whole[field] = value.clone();
    }
    Answer::Text(whole.to_string())
}

#[derive(Default)]
struct FakeHistory {
    turns: RefCell<Vec<ChatTurn>>,
}

impl ConversationLog for FakeHistory {
    fn memory(&self) -> String {
        String::new()
    }
    fn add(&self, name: &str, content: &str) {
        let turn = match name {
            "system" => ChatTurn::new(Role::System, content),
            "andy" => ChatTurn::new(Role::Assistant, content),
            _ => ChatTurn::new(Role::User, format!("{name}: {content}")),
        };
        self.turns.borrow_mut().push(turn);
    }
    fn get_history(&self) -> Vec<ChatTurn> {
        self.turns.borrow().clone()
    }
    fn save(&self) {}
}

impl FakeHistory {
    fn any(&self, holds: impl Fn(&str) -> bool) -> bool {
        self.turns.borrow().iter().any(|turn| holds(&turn.content))
    }
}

/// What a scripted call answers: a text, or nothing until it is given up.
enum Answer {
    Text(String),
    Never,
    /** Nothing, ever: a model that goes on writing whatever it is told, the signal to give up not heard. */
    Deaf,
    /** A fault of the program in the middle of a turn. */
    Panic,
}

struct Call {
    system: String,
    turns: Vec<ChatTurn>,
}

impl Call {
    /// The state, said last.
    fn state(&self) -> &str {
        &self.turns.last().expect("a call has turns").content
    }
}

type Needs = Box<dyn Fn(&str) -> f64>;
type Pages = Box<dyn Fn(&str) -> (String, String)>;
type Reads = Box<dyn Fn(&str) -> anyhow::Result<(&'static str, f64)>>;

/**
 * A model that plays a script: each call consumes the next answer. With `reads`, it also reads
 * messages (the `ReadingModel` of the TypeScript): each one as the kind and with the confidence
 * `reads` gives.
 */
struct ScriptedModel {
    calls: RefCell<Vec<Call>>,
    script: RefCell<VecDeque<Answer>>,
    /** The schema each call was held to. */
    schemas: RefCell<Vec<Value>>,
    reads: Option<Reads>,
    asked: RefCell<Vec<String>>,
    /** The chance the wiki is needed, by message; left out, never. */
    needs: RefCell<Needs>,
    /** The page asked for, by message. */
    pages: RefCell<Pages>,
    /** The messages a page was asked for. */
    lookups: RefCell<Vec<String>>,
}

impl ScriptedModel {
    fn new(reads: Option<Reads>) -> Self {
        ScriptedModel {
            calls: RefCell::default(),
            script: RefCell::default(),
            schemas: RefCell::default(),
            reads,
            asked: RefCell::default(),
            needs: RefCell::new(Box::new(|_| 0.0)),
            pages: RefCell::new(Box::new(|message| (message.to_string(), message.to_string()))),
            lookups: RefCell::default(),
        }
    }

    fn play(&self, script: Vec<Answer>) {
        *self.script.borrow_mut() = script.into();
    }

    fn count(&self) -> usize {
        self.calls.borrow().len()
    }
}

static NOW_SAYS: Lazy<Regex> = Lazy::new(|| Regex::new(r#"The player now says: "(.*)""#).expect("a pattern"));
static LETTERS: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?m)^([A-Z])\. (\w+):").expect("a pattern"));

#[async_trait(?Send)]
impl ChatModel for ScriptedModel {
    async fn send_request(&self, _turns: &[ChatTurn], _system: &str) -> anyhow::Result<String> {
        Err(anyhow!("the structured call should be used"))
    }

    fn can_structure(&self) -> bool {
        true
    }

    async fn send_structured(&self, turns: &[ChatTurn], system: &str, schema: &Value, signal: Option<&CancellationToken>) -> anyhow::Result<String> {
        if self.reads.is_some() && system.starts_with("The player asks something about Minecraft") {
            self.lookups.borrow_mut().push(turns[0].content.clone());
            let (page, about) = (self.pages.borrow())(&turns[0].content);
            return Ok(json!({ "page": page, "about": about }).to_string());
        }
        self.calls.borrow_mut().push(Call { system: system.to_string(), turns: turns.to_vec() });
        self.schemas.borrow_mut().push(schema.clone());
        let next = self.script.borrow_mut().pop_front();
        match next {
            None => Err(anyhow!("the model was called more often than scripted")),
            Some(Answer::Text(text)) => Ok(text),
            Some(Answer::Never) => {
                match signal {
                    Some(signal) => signal.cancelled().await,
                    None => futures::future::pending().await,
                }
                Err(anyhow!("aborted"))
            }
            Some(Answer::Deaf) => futures::future::pending().await,
            Some(Answer::Panic) => panic!("the model call went wrong"),
        }
    }

    fn reads_first_token(&self) -> bool {
        self.reads.is_some()
    }

    async fn first_token(&self, _system: &str, user: &str, _signal: Option<&CancellationToken>) -> anyhow::Result<Vec<TokenLogprob>> {
        let reads = self.reads.as_ref().ok_or_else(|| anyhow!("this model reads no message"))?;
        let message = &NOW_SAYS.captures(user).expect("the message is quoted")[1];
        // The decider asks in both orders: the letters follow the names.
        let letters: Vec<(String, String)> = LETTERS.captures_iter(user).map(|found| (found[1].to_string(), found[2].to_string())).collect();
        if user.contains("look something up in the Minecraft wiki") {
            let wiki = (self.needs.borrow())(message);
            return Ok(letters.into_iter().map(|(letter, name)| TokenLogprob { token: letter, logprob: (if name == "wiki" { wiki } else { 1.0 - wiki }).ln() }).collect());
        }
        self.asked.borrow_mut().push(user.to_string());
        let (kind, confidence) = reads(message)?;
        let others = letters.len() as f64 - 1.0;
        Ok(letters.into_iter().map(|(letter, name)| TokenLogprob { token: letter, logprob: (if name == kind { confidence } else { (1.0 - confidence) / others }).ln() }).collect())
    }
}

struct Setup {
    game: Rc<FakeGame>,
    model: Rc<ScriptedModel>,
    history: Rc<FakeHistory>,
    said: Rc<RefCell<Vec<String>>>,
    memory: Rc<Memory>,
    companion: Rc<Companion>,
    path: PathBuf,
    events: Rc<RefCell<Vec<ObserverEvent>>>,
    _folder: tempfile::TempDir,
}

impl Setup {
    fn settled(&self) -> usize {
        self.events.borrow().iter().filter(|event| matches!(event, ObserverEvent::Settled)).count()
    }
}

impl Setup {
    fn said(&self, line: &str) -> bool {
        self.said.borrow().iter().any(|said| said == line)
    }

    fn said_done(&self) -> bool {
        self.said.borrow().iter().any(|line| line.starts_with("Done:"))
    }

    fn near_player(&self) {
        self.game.player.borrow_mut().as_mut().expect("a player").distance = 3.0;
    }

    fn schema(&self, call: usize) -> Value {
        self.model.schemas.borrow()[call].clone()
    }
}

#[derive(Default)]
struct With {
    report_timeout_ms: Option<u64>,
    /** The conversation saved by a process that stopped, for the one that starts. */
    turns: Vec<ChatTurn>,
    /** How the model reads a player's message; left out, it cannot, and there is no decider. */
    reads: Option<Reads>,
    wiki: Option<Rc<dyn Wiki>>,
    /** What a process that starts again is given: the file of the one before, its queue taken up, what it carries, its own pause. */
    path: Option<PathBuf>,
    resume: bool,
    inv: Vec<(&'static str, i64)>,
    sleep: Option<Sleep>,
}

/// A process that starts again on the file of another.
fn restarted(path: &std::path::Path) -> With {
    With { path: Some(path.to_path_buf()), resume: true, ..With::default() }
}

fn setup() -> Setup {
    setup_with(With::default())
}

fn reading(reads: impl Fn(&str) -> (&'static str, f64) + 'static) -> With {
    With { reads: Some(Box::new(move |message| Ok(reads(message)))), ..With::default() }
}

fn setup_with(with: With) -> Setup {
    let game = Rc::new(FakeGame::new());
    if !with.inv.is_empty() {
        game.set_inv(&with.inv);
    }
    let model = Rc::new(ScriptedModel::new(with.reads));
    let events: Rc<RefCell<Vec<ObserverEvent>>> = Rc::default();
    let history = Rc::new(FakeHistory::default());
    *history.turns.borrow_mut() = with.turns;
    let said: Rc<RefCell<Vec<String>>> = Rc::default();
    let folder = tempfile::Builder::new().prefix("companion-").tempdir().expect("a folder");
    let path = with.path.unwrap_or_else(|| folder.path().join("companion.json"));
    let memory = Rc::new(Memory::new(&path, MemoryOptions::default()));
    let (heard, seen) = (said.clone(), events.clone());
    let companion = Companion::new(CompanionOptions {
        name: "andy".to_string(),
        data: shared_data(),
        world: game.clone(),
        skills: game.clone(),
        memory: memory.clone(),
        seed: None,
        history: history.clone(),
        model: model.clone(),
        decider: Decider::for_model(model.clone()),
        wiki: with.wiki,
        observe: Some(Rc::new(move |event| seen.borrow_mut().push(event.clone()))),
        template: "You are $NAME. $PERSONA Facts: $FACTS Places: $PLACES Summary: $SUMMARY".to_string(),
        persona: "Grumpy but loyal.".to_string(),
        patterns: None,
        progress_lines: None,
        say: Rc::new(move |message| heard.borrow_mut().push(message.to_string())),
        log_prompt: None,
        report_timeout_ms: Some(with.report_timeout_ms.unwrap_or(10_000)),
        sleep: Some(with.sleep.unwrap_or_else(no_wait)),
        now: None,
    });
    companion.start(with.resume);
    Setup { game, model, history, said, memory, companion, path, events, _folder: folder }
}

async fn until(condition: impl Fn() -> bool, label: &str) {
    for _ in 0..400 {
        if condition() {
            return;
        }
        wait(5).await;
    }
    panic!("timed out waiting for: {label}");
}

fn matches(text: &str, pattern: &str) -> bool {
    Regex::new(pattern).expect("a pattern").is_match(text)
}

#[tokio::test(flavor = "current_thread")]
async fn one_call_for_the_order_one_for_the_report_nothing_in_between() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.see("stone");
        s.near_player();
        s.model.play(vec![
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone pickaxe", "count": null }, { "type": "give", "item": "stone_pickaxe", "count": null }], "reply": "On it." })),
            turn(json!({ "reply": "Here is your pickaxe." })),
        ]);
        s.companion.on_player_message("louis", "make me a stone pickaxe and give it to me").await;
        until(|| s.said("Here is your pickaxe."), "the report").await;
        assert_eq!(s.model.count(), 2);
        assert_eq!(s.game.given.borrow().get("stone_pickaxe"), Some(&1));
        assert_eq!(s.said.borrow()[0], "On it.");
        let calls = s.model.calls.borrow();
        let report_call = &calls[1];
        assert!(report_call.turns.iter().any(|t| t.content.contains("TASK DONE: give all stone_pickaxe to louis")));
        assert!(report_call.state().starts_with("[STATE]"));
        assert!(calls[0].system.contains("Grumpy but loyal."));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn an_invalid_turn_is_retried_once_with_the_error_and_nothing_is_said_meanwhile() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.see("stone");
        s.model.play(vec![
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone_pikaxe", "count": 1 }], "reply": "Sure!" })),
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone_pickaxe", "count": 1 }], "reply": "Going." })),
            turn(json!({ "reply": "Done." })),
        ]);
        s.companion.on_player_message("louis", "stone pikaxe please").await;
        until(|| s.said("Done."), "the report").await;
        assert!(!s.said("Sure!"));
        assert!(s.model.calls.borrow()[1].turns.iter().any(|t| t.content.contains("Closest names: stone_pickaxe")));
        assert_eq!(s.game.count("stone_pickaxe"), 1);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn refused_twice_a_third_answer_that_sends_no_task_speaks_in_its_own_words_one_that_still_sends_tasks_is_not_believed() {
    local(async {
        let egg = || turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "ender_pearl", "count": 1 }], "reply": "On it!" }));
        let honest = setup();
        honest.model.play(vec![egg(), egg(), turn(json!({ "reply": "I cannot get ender pearls, sorry." }))]);
        honest.companion.on_player_message("louis", "find me an ender pearl").await;
        until(|| !honest.said.borrow().is_empty(), "a reply").await;
        assert_eq!(*honest.said.borrow(), ["I cannot get ender pearls, sorry."]);
        assert!(honest.model.calls.borrow()[2].turns.iter().any(|t| t.content.starts_with("REJECTED again")));
        assert!(honest.game.calls.borrow().is_empty());

        let stubborn = setup();
        stubborn.model.play(vec![egg(), egg(), turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "ender_pearl", "count": 1 }], "reply": "Found one, coming!" }))]);
        stubborn.companion.on_player_message("louis", "find me an ender pearl").await;
        until(|| !stubborn.said.borrow().is_empty(), "a reply").await;
        assert_eq!(*stubborn.said.borrow(), ["I cannot do that."]);
        assert!(stubborn.game.calls.borrow().is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn an_item_with_no_known_source_is_refused_instead_of_promised() {
    local(async {
        let s = setup();
        s.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "ender_pearl", "count": 1 }], "reply": "I will find one!" })), turn(json!({ "reply": "I cannot get ender pearls, sorry." }))]);
        s.companion.on_player_message("louis", "find me an ender pearl").await;
        until(|| !s.said.borrow().is_empty(), "a reply").await;
        assert_eq!(*s.said.borrow(), ["I cannot get ender pearls, sorry."]);
        assert!(s.game.calls.borrow().is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn chatting_during_a_task_does_not_interrupt_it() {
    local(async {
        let s = setup();
        // No tree in sight: the task keeps exploring while the player chats.
        s.game.hidden.borrow_mut().insert("oak_log".to_string(), 6);
        s.model.play(vec![
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "wood", "count": 3 }], "reply": "Looking for trees." })),
            turn(json!({ "reply": "Still looking!" })),
            turn(json!({ "reply": "Got the wood." })),
        ]);
        s.companion.on_player_message("louis", "get some wood").await;
        until(|| s.said("Looking for trees."), "first reply").await;
        s.companion.on_player_message("louis", "how is it going?").await;
        // The question may land while the task runs or just as it ends; either way it is answered
        // and the task is carried through rather than dropped.
        until(|| s.game.count("oak_log") == 3 && s.said("Still looking!"), "the answer and the wood").await;
        assert_eq!(s.game.hops.get(), 6);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_new_message_aborts_the_answer_being_generated() {
    local(async {
        let s = setup();
        s.model.play(vec![Answer::Never, turn(json!({ "reply": "Hello twice." }))]);
        s.companion.on_player_message("louis", "hello").await;
        until(|| s.model.count() == 1, "first call").await;
        s.companion.on_player_message("louis", "are you there?").await;
        until(|| s.said.borrow().len() == 1, "the reply").await;
        assert_eq!(*s.said.borrow(), ["Hello twice."]);
        assert_eq!(s.model.count(), 2);
        assert_eq!(s.history.turns.borrow().iter().filter(|t| t.role == Role::User).count(), 2);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn facts_and_places_survive_a_restart() {
    local(async {
        let first = setup();
        first.model.play(vec![turn(json!({ "tasks": [{ "type": "mark", "place": "Base" }], "queue": "append", "remember": ["Their name is Louis"], "reply": "Noted." })), turn(json!({ "reply": "Marked." }))]);
        first.game.here.set(Position { x: 5, y: 70, z: 9 });
        first.companion.on_player_message("louis", "my name is Louis, my base is here").await;
        until(|| first.said("Marked."), "the report").await;

        let memory = Memory::new(&first.path, MemoryOptions::default());
        assert_eq!(memory.facts("louis"), ["Their name is Louis"]);
        assert_eq!(Places::get(&memory, "base"), Some(Position { x: 5, y: 70, z: 9 }));
        // The spot, and the site it makes on its own.
        assert_eq!(memory.place_names(), ["base", "spot@base"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_slow_llm_does_not_hold_back_the_report() {
    local(async {
        let s = setup_with(With { report_timeout_ms: Some(30), ..With::default() });
        s.game.set_inv(&[("oak_log", 2)]);
        s.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "store", "item": "oak_log", "count": null, "into": null }], "reply": "Storing." })), Answer::Never]);
        s.companion.on_player_message("louis", "store the logs").await;
        until(|| s.said.borrow().len() == 2, "the canned report").await;
        assert!(s.said.borrow()[1].contains("there is no chest nearby"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn debug_commands_run_without_the_llm() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.companion.on_player_message("louis", "!obtain(\"oak_log\", 4)").await;
        until(|| s.said_done(), "the canned report").await;
        assert_eq!(s.game.count("oak_log"), 4);
        assert_eq!(s.model.count(), 0);
        s.companion.on_player_message("louis", "!plan stone_pickaxe").await;
        assert!(s.said.borrow().last().expect("a line").starts_with("Plan: craft oak_planks"));
        s.companion.on_player_message("louis", "!obtain nonsense").await;
        assert!(s.said.borrow().last().expect("a line").contains("is not an item"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_finished_task_does_not_let_the_model_start_something_nobody_asked_for() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.game.see("iron_ore");
        s.game.see("stone");
        s.model.play(vec![
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "oak_log", "count": 2 }], "reply": "Getting wood." })),
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "raw_iron", "count": 3 }], "stance": "follow", "reply": "Wood is here." })),
        ]);
        s.companion.on_player_message("louis", "get me two logs").await;
        until(|| s.said_done(), "the report").await;
        wait(30).await;
        // Its reply came with tasks nobody asked for: what happened is said instead, so nothing is promised.
        assert!(!s.said("Wood is here."));
        assert_eq!(s.model.count(), 2);
        assert_eq!(s.game.inv.borrow().get("raw_iron"), None);
        assert!(!s.game.calls.borrow().iter().any(|call| call == "follow"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn the_report_of_tasks_done_is_held_to_a_turn_with_nothing_new_in_it_no_task_or_the_handing_over_of_what_was_obtained() {
    local(async {
        let tasks_of = |schema: Value| schema["properties"]["tasks"].clone();
        let marked = setup();
        marked.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "mark", "place": "home" }], "reply": "Noted." })), turn(json!({ "reply": "Home it is." }))]);
        marked.companion.on_player_message("louis", "this is home").await;
        until(|| marked.said("Home it is."), "the report").await;
        assert_eq!([tasks_of(marked.schema(0)).get("maxItems").cloned(), tasks_of(marked.schema(1)).get("maxItems").cloned()], [None, Some(json!(0))]);
        // Something was obtained: it may be handed over, and nothing else.
        let fetched = setup();
        fetched.game.see("oak_log");
        fetched.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "oak_log", "count": 2 }], "reply": "Getting wood." })), turn(json!({ "reply": "Got it." }))]);
        fetched.companion.on_player_message("louis", "get two logs").await;
        until(|| fetched.said("Got it."), "the report").await;
        let report = tasks_of(fetched.schema(1));
        assert_eq!([report["maxItems"].clone(), report["items"]["properties"]["type"]["const"].clone()], [json!(2), json!("give")]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn handing_over_what_was_just_obtained_is_the_end_of_the_request_not_something_nobody_asked_for() {
    local(async {
        let s = setup();
        s.game.see("oak_log");
        s.near_player();
        s.model.play(vec![
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "oak_log", "count": 2 }], "reply": "Getting wood." })),
            turn(json!({ "queue": "replace", "tasks": [{ "type": "give", "item": "oak_log", "count": 2 }], "reply": "Here you go." })),
            turn(json!({ "reply": "All yours." })),
        ]);
        s.companion.on_player_message("louis", "get me two logs").await;
        until(|| s.said("All yours."), "the second report").await;
        assert_eq!(s.game.given.borrow().get("oak_log"), Some(&2));
        assert!(s.said("Here you go."));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn after_a_death_the_bot_goes_back_to_where_it_died_and_the_player_hears_about_it() {
    local(async {
        let s = setup();
        s.model.play(vec![turn(json!({ "reply": "I died, going back for my things." })), turn(json!({ "reply": "Got them." })), turn(json!({ "reply": "Got them." }))]);
        // It was carrying something the last time it worked: that is what there is to go back for.
        s.game.set_inv(&[("oak_log", 3)]);
        s.companion.on_player_message("louis", "!mark camp").await;
        until(|| s.said_done(), "the first task").await;
        s.game.set_inv(&[]);
        let grave = Position { x: 40, y: 30, z: -12 };
        s.companion.on_death(grave, "You died.").await;
        until(|| s.history.any(|content| content.starts_with("TASK DONE: go back for what was dropped")), "the walk back").await;
        assert_eq!(s.game.here.get(), grave);
        assert!(s.history.any(|content| content.contains("on your way back to pick your things up")));
        assert!(s.history.any(|content| content.starts_with("TASK DONE: go back for what was dropped")));
    })
    .await;
}

fn task(written: Value) -> Task {
    serde_json::from_value(written).expect("a task")
}

#[test]
fn dying_on_the_way_back_to_its_things_the_bot_leaves_them_there() {
    let grave = Position { x: 40, y: 30, z: -12 };
    let wood = task(json!({ "type": "obtain", "items": ["oak_log"], "count": 2 }));
    let recover = |at: Position| task(json!({ "type": "recover", "at": at }));
    assert_eq!(queue_after_death(std::slice::from_ref(&wood), grave), [recover(grave), wood.clone()]);
    assert_eq!(queue_after_death(&[recover(grave), wood.clone()], Position { x: 41, y: 30, z: -12 }), [wood]);
    assert_eq!(queue_after_death(&[], grave), [recover(grave)]);
}

#[tokio::test(flavor = "current_thread")]
async fn a_death_with_empty_bags_or_far_from_where_the_bot_respawns_is_not_worth_a_trip_back() {
    local(async {
        let s = setup();
        s.model.play(vec![turn(json!({ "reply": "Ouch." }))]);
        s.companion.on_death(Position { x: 40, y: 30, z: -12 }, "You died.").await;
        until(|| s.model.count() == 1, "the report").await;
        assert!(!s.game.calls.borrow().iter().any(|call| call == "goTo"));
        assert!(s.history.any(|content| content.contains("not worth the trip back")));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_process_that_stopped_before_answering_answers_when_it_starts_again_as_many_tries_in_as_it_was() {
    local(async {
        let asked = vec![ChatTurn::new(Role::User, "louis: come here")];
        let fresh = setup_with(With { turns: asked.clone(), ..With::default() });
        fresh.model.play(vec![turn(json!({ "reply": "Coming!" }))]);
        until(|| fresh.said("Coming!"), "the answer owed").await;

        // Stopped after a second refusal: the last try, then the player is told.
        let refused = [asked.clone(), vec![ChatTurn::new(Role::Assistant, "{}"), ChatTurn::new(Role::System, "REJECTED again, nothing was said or done: no.")]].concat();
        let late = setup_with(With { turns: refused, ..With::default() });
        late.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "ender_pearl", "count": 1 }], "reply": "Found one!" }))]);
        until(|| !late.said.borrow().is_empty(), "the last answer").await;
        assert_eq!(*late.said.borrow(), ["I cannot do that."]);

        // Answered already: nothing is asked.
        let answered = setup_with(With { turns: [asked, vec![ChatTurn::new(Role::Assistant, "{}")]].concat(), ..With::default() });
        wait(20).await;
        assert_eq!(answered.model.count(), 0);
    })
    .await;
}

#[test]
fn after_a_death_far_from_a_build_the_build_is_laid_out_again_from_where_the_bot_came_back() {
    let frame = json!({ "origin": { "x": 2000, "y": 70, "z": 0 }, "facing": "south" });
    let written = |cells: Value, frame: Value| json!({ "type": "build", "shape": { "kind": "single" }, "block": "fire", "where": { "kind": "here" }, "direction": null, "cells": cells, "site": { "key": "portal", "frame": frame } });
    let build = task(written(json!([{ "x": 2000, "y": 71, "z": 1, "block": "fire" }]), frame));
    let far = relocated(std::slice::from_ref(&build), Position { x: 0, y: 70, z: 0 });
    assert_eq!(serde_json::to_value(&far[0]).expect("written"), written(Value::Null, Value::Null));
    // Close by, the build stays where it was laid out.
    let near = relocated(std::slice::from_ref(&build), Position { x: 1950, y: 70, z: 0 });
    assert_eq!(near, [build]);
}

#[tokio::test(flavor = "current_thread")]
async fn what_grows_around_is_said_the_fruit_beside_a_stem_as_the_ripe_crop_saplings_left_to_the_trees() {
    local(async {
        let s = setup();
        for block in ["wheat", "pumpkin_stem", "pumpkin", "oak_sapling"] {
            s.game.see(block);
        }
        s.model.play(vec![turn(json!({ "reply": "Not yet." }))]);
        s.companion.on_player_message("louis", "is there anything to eat?").await;
        until(|| s.model.count() == 1, "the call").await;
        assert!(matches(s.model.calls.borrow()[0].state(), r"In sight: wheat growing, pumpkin \(ripe\)\."));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_message_read_as_talk_cannot_start_a_task_nor_change_the_stance_the_reading_is_said_with_the_state_only() {
    local(async {
        let s = setup_with(reading(|_| ("talk", 0.95)));
        s.model.play(vec![turn(json!({ "reply": "You are welcome." }))]);
        s.companion.on_player_message("louis", "thanks, that is perfect").await;
        until(|| !s.said.borrow().is_empty(), "a reply").await;
        let schema = s.schema(0);
        assert_eq!(schema["properties"]["tasks"]["maxItems"], json!(0));
        assert_eq!(schema["properties"]["queue"]["const"], json!("keep"));
        assert_eq!(schema["properties"]["stance"]["const"], json!("keep"));
        assert!(matches(s.model.calls.borrow()[0].state(), r"(?s)\[STATE\].*read this way: they are only talking\.$"));
        assert!(!s.history.any(|content| content.contains("read this way")));
        let events = s.events.borrow();
        let decision = events.iter().find(|event| event.kind() == "decision");
        assert!(matches!(decision, Some(ObserverEvent::Decision { reading, confidence, .. }) if reading == "talk" && (confidence - 0.95).abs() < 1e-9));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn an_order_is_held_to_replacing_or_adding_a_message_the_model_is_not_sure_of_holds_the_turn_to_nothing() {
    local(async {
        let s = setup_with(reading(|message| if message.contains("pickaxe") { ("order", 0.9) } else { ("talk", 0.6) }));
        s.game.see("oak_log");
        s.game.see("stone");
        s.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone_pickaxe", "count": 1 }], "reply": "On it." })), turn(json!({ "reply": "Done." })), turn(json!({ "reply": "Right behind you." }))]);
        s.companion.on_player_message("louis", "make a stone pickaxe").await;
        until(|| s.said("Done."), "the report").await;
        let order = s.schema(0);
        let modes: Vec<Value> = order["properties"]["queue"]["anyOf"].as_array().expect("a choice of modes").iter().map(|mode| mode["const"].clone()).collect();
        assert_eq!(modes, [json!("replace"), json!("append")]);
        assert_eq!(order["properties"]["tasks"].get("maxItems"), None);

        // Talk, at six in ten: not enough to forbid the model what the player may have asked for.
        s.companion.on_player_message("louis", "follow me").await;
        until(|| s.said("Right behind you."), "the answer").await;
        let unsure = s.schema(2);
        assert_eq!(unsure["properties"]["queue"].get("const"), None);
        assert_eq!(unsure["properties"]["stance"].get("const"), None);
        assert!(!s.model.calls.borrow()[2].state().contains("read this way"));
        let readings: Vec<String> = s.events.borrow().iter().filter_map(|event| if let ObserverEvent::Decision { reading, .. } = event { Some(reading.clone()) } else { None }).collect();
        assert_eq!(readings, ["order", "unclear"]);
        // The report of the task answers no player: nothing is read for it. Two messages, each asked in both orders.
        assert_eq!(s.model.asked.borrow().len(), 4);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_refused_turn_is_written_again_under_the_same_reading_without_asking_what_the_message_was_again() {
    local(async {
        let s = setup_with(reading(|_| ("order", 0.9)));
        s.game.see("oak_log");
        s.game.see("stone");
        s.model.play(vec![
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone_pikaxe", "count": 1 }], "reply": "Sure!" })),
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone_pickaxe", "count": 1 }], "reply": "Going." })),
            turn(json!({ "reply": "Done." })),
        ]);
        s.companion.on_player_message("louis", "stone pikaxe please").await;
        until(|| s.said("Done."), "the report").await;
        assert_eq!(s.model.asked.borrow().len(), 2);
        assert!(matches(s.model.calls.borrow()[1].state(), r"read this way: they want something done now\.$"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_message_that_could_not_be_read_is_answered_as_before_and_the_failure_is_said() {
    local(async {
        let s = setup_with(With { reads: Some(Box::new(|_| Err(anyhow!("no log probabilities")))), ..With::default() });
        s.model.play(vec![turn(json!({ "reply": "Hello." }))]);
        s.companion.on_player_message("louis", "hello").await;
        until(|| !s.said.borrow().is_empty(), "a reply").await;
        assert_eq!(s.schema(0)["properties"]["tasks"].get("maxItems"), None);
        assert!(s.events.borrow().iter().any(|event| matches!(event, ObserverEvent::LlmFailed { error } if error.starts_with("decision:"))));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_task_keeps_what_it_answers_saved_with_the_queue_and_the_model_reads_it_with_where_the_work_is_at() {
    local(async {
        let s = setup();
        // No tree in sight, and the search held at its first step: the task is still exploring when the
        // player asks, however fast the rest runs.
        s.game.hidden.borrow_mut().insert("oak_log".to_string(), 6);
        s.near_player();
        let (searching, go_on) = (Rc::new(Cell::new(false)), Rc::new(Cell::new(false)));
        let (begun, held) = (searching.clone(), go_on.clone());
        *s.game.gate.borrow_mut() = Some(Rc::new(move |gesture| {
            let (begun, held, explores) = (begun.clone(), held.clone(), gesture == "explore");
            async move {
                if explores {
                    begun.set(true);
                    while !held.get() {
                        wait(1).await;
                    }
                }
            }
            .boxed_local()
        }));
        s.model.play(vec![
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "wood", "count": 3 }, { "type": "give", "item": "wood", "count": 3 }], "reply": "Looking for trees." })),
            turn(json!({ "reply": "Still looking!" })),
            turn(json!({ "reply": "Here is the wood." })),
        ]);
        s.companion.on_player_message("louis", "get me some wood").await;
        until(|| searching.get(), "the search under way").await;
        // Saved with the queue: a process that starts again knows what its tasks are for.
        let purpose = |nth: i64| Some(Purpose { asked: Some("get me some wood".to_string()), by: Some("louis".to_string()), nth: Some(nth), of: Some(2), ..Purpose::default() });
        assert_eq!(s.memory.executor_state().queue.last().and_then(|task| task.purpose.clone()), purpose(2));
        s.companion.on_player_message("louis", "how is it going?").await;
        until(|| s.said("Still looking!"), "the answer").await;
        go_on.set(true);
        until(|| s.said("Here is the wood."), "the report").await;
        let finished: Vec<Option<Purpose>> = s.events.borrow().iter().filter_map(|event| if let ObserverEvent::Executor(ExecutorEvent::TaskFinished { report, .. }) = event { Some(report.task().purpose.clone()) } else { None }).collect();
        assert_eq!(finished, [purpose(1), purpose(2)]);
        assert!(matches(
            s.model.calls.borrow()[1].state(),
            r#"Current task: obtain 3 any log \(task 1 of 2, asked by louis: "get me some wood"\), then: give 3 any log to louis\. Right now: looking further away for oak log\."#
        ));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn an_answer_to_what_a_refusal_made_the_bot_ask_is_not_read_on_its_own() {
    local(async {
        let user = |content: &str| ChatTurn::new(Role::User, content);
        let system = |content: &str| ChatTurn::new(Role::System, content);
        let assistant = |content: &str| ChatTurn::new(Role::Assistant, content);
        assert!(answers_refusal(&[user("louis: build a paddock"), system("REJECTED, nothing was said or done: ..."), assistant(r#"{"reply":"Which animal?"}"#), user("louis: cows")]));
        assert!(!answers_refusal(&[user("louis: hello"), assistant(r#"{"reply":"Hi."}"#), user("louis: cows")]));
        assert!(answers_refusal(&[system("REJECTED, ..."), user("louis: cows")]));
        assert!(!answers_refusal(&[]));

        // Read alone, "stone" is talk; held to talk, the turn could not send the task it completes.
        let s = setup_with(reading(|message| if message.contains("pickaxe") { ("order", 0.9) } else { ("talk", 0.95) }));
        s.game.see("oak_log");
        s.game.see("stone");
        s.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone_pikaxe", "count": 1 }], "reply": "Sure!" })), turn(json!({ "queue": "replace", "reply": "Which pickaxe: wooden or stone?" }))]);
        s.companion.on_player_message("louis", "a pickaxe would be nice").await;
        until(|| s.said("Which pickaxe: wooden or stone?"), "the question").await;
        s.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone_pickaxe", "count": 1 }], "reply": "Stone it is." })), turn(json!({ "reply": "Done." }))]);
        s.companion.on_player_message("louis", "stone").await;
        until(|| s.said("Done."), "the report").await;
        assert_eq!(s.game.count("stone_pickaxe"), 1);
    })
    .await;
}

// ---- the wiki ----------------------------------------------------------------------

fn axolotl() -> Excerpt {
    Excerpt { page: "Axolotl".to_string(), text: "[Intro] An axolotl is a passive aquatic mob.\n[Breeding] They cannot be bred again for 5 minutes.".to_string(), sections: vec!["Intro".to_string(), "Breeding".to_string()], cached: false }
}

/// A wiki that answers `found`, or fails, and counts what it was asked.
struct FakeWiki {
    found: Result<Option<Excerpt>, &'static str>,
    asked: RefCell<Vec<WikiRequest>>,
}

#[async_trait(?Send)]
impl Wiki for FakeWiki {
    async fn lookup(&self, request: &WikiRequest, _signal: Option<&CancellationToken>) -> anyhow::Result<Option<Excerpt>> {
        self.asked.borrow_mut().push(request.clone());
        self.found.clone().map_err(|err| anyhow!(err))
    }
}

fn fake_wiki(found: Result<Option<Excerpt>, &'static str>) -> Rc<FakeWiki> {
    Rc::new(FakeWiki { found, asked: RefCell::default() })
}

fn talking(talk: f64) -> impl Fn(&str) -> (&'static str, f64) {
    move |_| ("talk", talk)
}

fn with_wiki(wiki: &Rc<FakeWiki>, reads: impl Fn(&str) -> (&'static str, f64) + 'static) -> With {
    With { wiki: Some(wiki.clone()), ..reading(reads) }
}

#[tokio::test(flavor = "current_thread")]
async fn a_message_that_needs_the_wiki_gets_the_page_in_this_turn_only() {
    local(async {
        let wiki = fake_wiki(Ok(Some(axolotl())));
        let s = setup_with(with_wiki(&wiki, talking(0.95)));
        *s.model.needs.borrow_mut() = Box::new(|_| 0.6);
        *s.model.pages.borrow_mut() = Box::new(|_| ("Axolotl".to_string(), "breeding".to_string()));
        s.model.play(vec![turn(json!({ "reply": "Five minutes between two litters." }))]);
        s.companion.on_player_message("louis", "comment on fait se reproduire des axolotls ?").await;
        until(|| !s.said.borrow().is_empty(), "the answer").await;
        assert_eq!(*wiki.asked.borrow(), [WikiRequest { page: "Axolotl".to_string(), about: "breeding".to_string() }]);
        let calls = s.model.calls.borrow();
        let state = calls[0].state();
        assert!(state.contains("WIKI (page \"Axolotl\""));
        assert!(state.contains("5 minutes"));
        // For this answer only: neither the conversation nor the memory keeps it.
        assert!(!s.history.any(|content| content.contains("WIKI")));
        assert!(calls.iter().all(|call| !call.system.contains("5 minutes")));
        let events = s.events.borrow();
        let event = events.iter().find(|event| event.kind() == "wiki");
        assert!(matches!(event, Some(ObserverEvent::Wiki { looked: true, page: Some(page), sections: Some(sections), .. }) if page == "Axolotl" && sections.iter().any(|section| section == "Breeding")));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_message_that_needs_nothing_asks_nothing_of_the_wiki() {
    local(async {
        let wiki = fake_wiki(Ok(Some(axolotl())));
        let s = setup_with(with_wiki(&wiki, talking(0.95)));
        *s.model.needs.borrow_mut() = Box::new(|_| 0.02);
        s.model.play(vec![turn(json!({ "reply": "Salut !" }))]);
        s.companion.on_player_message("louis", "salut").await;
        until(|| !s.said.borrow().is_empty(), "the answer").await;
        assert_eq!(wiki.asked.borrow().len(), 0);
        assert_eq!(s.model.lookups.borrow().len(), 0);
        assert!(!s.model.calls.borrow()[0].state().contains("WIKI"));
        let events = s.events.borrow();
        assert!(matches!(events.iter().find(|event| event.kind() == "wiki"), Some(ObserverEvent::Wiki { looked: false, .. })));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_wiki_that_cannot_be_reached_is_said_to_the_model_and_the_turn_goes_on() {
    local(async {
        let wiki = fake_wiki(Err("offline"));
        let s = setup_with(with_wiki(&wiki, talking(0.95)));
        *s.model.needs.borrow_mut() = Box::new(|_| 0.6);
        s.model.play(vec![turn(json!({ "reply": "Je ne suis pas sûr." }))]);
        s.companion.on_player_message("louis", "comment on bat le dragon ?").await;
        until(|| !s.said.borrow().is_empty(), "the answer").await;
        assert!(s.model.calls.borrow()[0].state().contains("could not be reached"));
        assert!(s.events.borrow().iter().any(|event| event.kind() == "wiki_failed"));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_refused_turn_is_asked_again_with_the_same_page_without_a_second_lookup() {
    local(async {
        let wiki = fake_wiki(Ok(Some(axolotl())));
        let s = setup_with(with_wiki(&wiki, |message| if message.contains("pickaxe") { ("order", 0.9) } else { ("talk", 0.9) }));
        s.game.see("oak_log");
        s.game.see("stone");
        *s.model.needs.borrow_mut() = Box::new(|_| 0.6);
        s.model.play(vec![
            turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "stone_pikaxe", "count": 1 }], "reply": "Sure!" })),
            // An order replaces the queue, even with nothing to put in it.
            turn(json!({ "queue": "replace", "reply": "Je ne peux pas." })),
        ]);
        s.companion.on_player_message("louis", "make me a stone pickaxe").await;
        until(|| !s.said.borrow().is_empty(), "the answer").await;
        assert_eq!(wiki.asked.borrow().len(), 1);
        assert!(s.model.calls.borrow().iter().all(|call| call.state().contains("WIKI (page \"Axolotl\"")));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn what_the_wiki_said_is_never_remembered_as_a_fact_and_a_request_the_model_cannot_write_sends_nothing() {
    local(async {
        let wiki = fake_wiki(Ok(Some(axolotl())));
        let s = setup_with(with_wiki(&wiki, talking(0.95)));
        *s.model.needs.borrow_mut() = Box::new(|_| 0.6);
        *s.model.pages.borrow_mut() = Box::new(|_| (String::new(), String::new()));
        s.model.play(vec![turn(json!({ "reply": "Je ne sais pas.", "remember": ["the player owes the wiki ten diamonds"] }))]);
        s.companion.on_player_message("louis", "comment on fait se reproduire des axolotls ? ma base est en 120 64 -30").await;
        until(|| !s.said.borrow().is_empty(), "the answer").await;
        // Nothing of what the player said went to the wiki: the model's request was empty, so there was none.
        assert_eq!(wiki.asked.borrow().len(), 0);
        assert_eq!(s.memory.facts("louis"), Vec::<String>::new());
    })
    .await;
}

// ---- what a restart must not lose ----------------------------------------------------

#[tokio::test(flavor = "current_thread")]
async fn a_second_death_after_a_restart_still_trips_the_breaker() {
    local(async {
        let first = setup();
        first.model.play(vec![turn(json!({ "reply": "Ouch." }))]);
        first.companion.on_death(Position { x: 40, y: 30, z: -12 }, "You died.").await;
        until(|| first.said("Ouch."), "the first death told").await;

        let second = setup_with(restarted(&first.path));
        second.model.play(vec![turn(json!({ "reply": "I keep getting killed." }))]);
        second.companion.on_death(Position { x: 40, y: 30, z: -12 }, "You died.").await;
        until(|| second.said("I keep getting killed."), "the second death told").await;
        assert!(second.history.any(|content| content.contains("That is 2 deaths in a few minutes")));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_search_the_player_was_told_of_is_still_agreed_to_after_a_restart() {
    local(async {
        let search = || turn(json!({ "queue": "replace", "tasks": [{ "type": "search", "item": "carrot", "count": 2 }], "reply": "Off I go." }));
        let first = setup();
        first.model.play(vec![search(), turn(json!({ "reply": "That means a long search. Shall I?" }))]);
        first.companion.on_player_message("louis", "find me carrots").await;
        until(|| first.said("That means a long search. Shall I?"), "the offer").await;
        assert!(first.history.any(|content| content.contains("The player has not agreed to a search yet")));

        // The process starts again before the player answers: their yes is still a yes.
        let second = setup_with(restarted(&first.path));
        second.game.hidden.borrow_mut().insert("carrots:ripe".to_string(), 2);
        second.model.play(vec![search(), turn(json!({ "reply": "Found some." }))]);
        second.companion.on_player_message("louis", "yes, go").await;
        until(|| second.said("Found some."), "the search done").await;
        assert!(!second.history.any(|content| content.starts_with("REJECTED")));
        assert_eq!(second.game.count("carrot"), 2);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_task_finished_and_not_yet_reported_is_reported_after_a_restart() {
    local(async {
        let first = setup();
        first.game.see("oak_log");
        first.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "obtain", "item": "oak_log", "count": 2 }], "reply": "Getting wood." })), Answer::Never]);
        first.companion.on_player_message("louis", "get two logs").await;
        until(|| first.model.count() == 2, "the report being written").await;
        // The process stops here, the report still being written: its file as it is now is what the next one finds.
        let folder = tempfile::tempdir().expect("a folder");
        let left = folder.path().join("companion.json");
        std::fs::copy(&first.path, &left).expect("copied");

        let second = setup_with(restarted(&left));
        until(|| !second.said.borrow().is_empty(), "the report owed").await;
        assert!(second.said.borrow()[0].starts_with("Done:"));
        assert_eq!(second.model.count(), 0);
        // Said, it is owed no more.
        assert!(Memory::new(&left, MemoryOptions::default()).unreported().is_empty());
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_bot_that_starts_with_full_bags_and_dies_before_its_first_task_goes_back_for_them() {
    local(async {
        let s = setup_with(With { inv: vec![("oak_log", 3)], ..With::default() });
        s.model.play(vec![turn(json!({ "reply": "Going back." })), turn(json!({ "reply": "Got them." })), turn(json!({ "reply": "Got them." }))]);
        s.game.set_inv(&[]);
        let grave = Position { x: 40, y: 30, z: -12 };
        s.companion.on_death(grave, "You died.").await;
        until(|| s.history.any(|content| content.starts_with("TASK DONE: go back for what was dropped")), "the walk back").await;
        assert!(s.history.any(|content| content.contains("on your way back to pick your things up")));
    })
    .await;
}

// ---- debug commands ------------------------------------------------------------------

#[tokio::test(flavor = "current_thread")]
async fn dig_takes_a_direction_with_or_without_a_depth() {
    local(async {
        let dug = |command: &'static str| async move {
            let s = setup();
            s.companion.on_player_message("louis", command).await;
            let started = || {
                s.events.borrow().iter().find_map(|event| match event {
                    ObserverEvent::Executor(ExecutorEvent::TaskStarted { task }) if task.kind() == "dig" => Some(serde_json::to_value(task).expect("written")),
                    _ => None,
                })
            };
            until(|| started().is_some() || s.said.borrow().iter().any(|line| line.starts_with("Usage")), "the room begun, or the usage said").await;
            let started = started();
            s.companion.on_player_message("louis", "!stop").await;
            let first = s.said.borrow().first().cloned();
            match started {
                Some(task) => {
                    let mut room = task["room"].clone();
                    room["direction"] = task["direction"].clone();
                    room
                }
                None => json!(first),
            }
        };
        assert_eq!(dug("!dig 3 4 3 north").await, json!({ "width": 3, "length": 4, "height": 3, "depth": 0, "direction": "north" }));
        assert_eq!(dug("!dig 3 4 3 2 north").await, json!({ "width": 3, "length": 4, "height": 3, "depth": 2, "direction": "north" }));
        assert_eq!(dug("!dig 3 4 3 2").await, json!({ "width": 3, "length": 4, "height": 3, "depth": 2, "direction": null }));
        assert_eq!(dug("!dig 3 4 3").await, json!({ "width": 3, "length": 4, "height": 3, "depth": 0, "direction": null }));
        // A size that is no number is no size.
        assert!(dug("!dig 3 wide 3").await.as_str().is_some_and(|said| said.starts_with("Usage: !dig")));
        assert!(dug("!dig 3 4").await.as_str().is_some_and(|said| said.starts_with("Usage: !dig")));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn say_in_capitals_is_the_same_command_as_say() {
    local(async {
        let s = setup();
        s.companion.on_player_message("louis", "!SAY /time set day").await;
        s.companion.on_player_message("louis", "!say hi").await;
        assert_eq!(*s.said.borrow(), ["/time set day", "hi"]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_search_typed_by_hand_needs_no_agreement_one_the_model_sends_does() {
    local(async {
        let typed = setup();
        typed.game.hidden.borrow_mut().insert("carrots:ripe".to_string(), 2);
        typed.companion.on_player_message("louis", "!search carrot 2").await;
        until(|| typed.said_done(), "the search").await;
        assert_eq!(typed.said.borrow()[0], "OK: !search carrot 2");

        let written = setup();
        written.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "search", "item": "carrot", "count": 2 }], "reply": "Off I go." })), turn(json!({ "reply": "Shall I?" }))]);
        written.companion.on_player_message("louis", "find me carrots").await;
        until(|| written.said("Shall I?"), "the offer").await;
        assert!(!written.said("Off I go."));
    })
    .await;
}

// ---- the loop ------------------------------------------------------------------------

#[tokio::test(flavor = "current_thread")]
async fn the_last_words_after_two_refusals_are_said_trimmed() {
    local(async {
        // Nobody has spoken yet: a stance that needs a player is refused, three times over, with no task in the turn.
        let s = setup();
        s.model.play(vec![turn(json!({ "stance": "follow", "reply": "Coming." })), turn(json!({ "stance": "follow", "reply": "Coming." })), turn(json!({ "stance": "follow", "reply": "  I have nobody to follow.\n" }))]);
        s.companion.on_game_event("You woke up.").await;
        until(|| !s.said.borrow().is_empty(), "a reply").await;
        assert_eq!(*s.said.borrow(), ["I have nobody to follow."]);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn the_respawn_is_waited_for_with_the_pause_the_companion_was_given() {
    local(async {
        let pauses: Rc<RefCell<Vec<u64>>> = Rc::default();
        let counted = pauses.clone();
        let s = setup_with(With {
            sleep: Some(Rc::new(move |ms| {
                counted.borrow_mut().push(ms);
                futures::future::ready(()).boxed_local()
            })),
            ..With::default()
        });
        s.model.play(vec![turn(json!({ "reply": "Ouch." }))]);
        // The bot never leaves the spot it died on: the whole wait is sat through, and none of it on the clock.
        let grave = s.game.here.get();
        let started = std::time::Instant::now();
        s.companion.on_death(grave, "You died.").await;
        assert!(started.elapsed().as_millis() < 1000);
        assert_eq!(pauses.borrow().iter().filter(|ms| **ms == 200).count(), 25);
        assert!(s.history.any(|content| content.contains("not worth the trip back")));
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_command_that_ends_at_once_says_settled_once() {
    local(async {
        let s = setup();
        // The stance wakes the engine, which finds nothing to do, while the command returns: one quiet moment, seen twice.
        s.companion.on_player_message("louis", "!stance follow").await;
        wait(30).await;
        assert_eq!(s.settled(), 1);
        // A second command is a second quiet moment.
        s.companion.on_player_message("louis", "!stance free").await;
        wait(30).await;
        assert_eq!(s.settled(), 2);
    })
    .await;
}

#[tokio::test(flavor = "current_thread")]
async fn a_report_the_model_will_not_let_go_of_does_not_hold_the_next_message() {
    local(async {
        let s = setup_with(With { report_timeout_ms: Some(30), ..With::default() });
        s.game.set_inv(&[("oak_log", 2)]);
        s.model.play(vec![turn(json!({ "queue": "replace", "tasks": [{ "type": "store", "item": "oak_log", "count": null, "into": null }], "reply": "Storing." })), Answer::Deaf, turn(json!({ "reply": "Still here." }))]);
        s.companion.on_player_message("louis", "store the logs").await;
        until(|| s.said.borrow().len() == 2, "the canned report").await;
        s.companion.on_player_message("louis", "are you there?").await;
        until(|| s.said("Still here."), "the answer to the next message").await;
    })
    .await;
}

// Not in the TypeScript tests: its loop ends in a `finally`, which here is a guard dropped.
#[tokio::test(flavor = "current_thread")]
async fn a_turn_that_panics_does_not_leave_the_loop_held() {
    local(async {
        let s = setup();
        s.model.play(vec![Answer::Panic, turn(json!({ "reply": "Still here." }))]);
        s.companion.on_player_message("louis", "hello").await;
        until(|| s.model.count() == 1, "the call that went wrong").await;
        wait(10).await;
        s.companion.on_player_message("louis", "are you there?").await;
        until(|| s.said("Still here."), "the answer to the next message").await;
    })
    .await;
}

// ---- left by the layers below, which could not reach up here ----------------------------

// defense.test.ts
#[test]
fn dying_twice_in_a_few_minutes_trips_the_breaker_an_old_death_does_not_count() {
    let now = 1_000_000_000;
    assert_eq!(recent_deaths(&[], now).len(), 1);
    assert!(recent_deaths(&[now - 60_000], now).len() >= DEATHS_TOO_MANY);
    assert_eq!(recent_deaths(&[now - DEATHS_WINDOW_MS - 1], now).len(), 1);
}

// patterns.test.ts, "a parameter with no default has to be given: the player is asked for it, and
// nothing is made up": the one assertion of it that needs `describe_task`.
#[test]
fn what_a_pattern_builds_is_said_by_its_name_and_each_task_knows_which_pattern_it_is_part_of() {
    let data = shared_data();
    let paddock: Pattern = serde_json::from_value(json!({
        "format": 1,
        "name": "paddock",
        "doc": "A pen for one kind of animal.",
        "params": { "animal": { "choices": ["cow", "sheep"], "doc": "Which animal is kept there." }, "count": { "min": 2, "max": 8 }, "size": { "default": 5, "min": 3, "max": 9 } },
        "steps": [{ "type": "do", "pattern": "pen", "args": { "width": "=size", "length": "=size" } }],
    }))
    .expect("a pattern");
    let mut taught: IndexMap<String, Pattern> = load_library(&default_library(), &*data).patterns;
    taught.insert("paddock".to_string(), paddock);
    let asked: Turn = serde_json::from_value(json!({
        "queue": "replace",
        "tasks": [{ "type": "do", "pattern": "paddock", "args": { "animal": "cow", "count": 4 }, "at": null, "direction": null, "site": null, "terrain": null }],
        "stance": "keep",
        "remember": [],
        "reply": "",
    }))
    .expect("a turn");
    let game = FakeGame::new();
    let mut context = ValidationContext::new(&*data, &game, Some("louis"));
    context.patterns = Some(&taught);
    let given = validate_turn(&asked, &context).expect("a paddock for cows is fine");
    let said: Vec<(String, Option<Purpose>)> = given.tasks.iter().map(|task| (describe_task(task), task.purpose.clone())).collect();
    assert_eq!(said, [("build the pen".to_string(), Some(Purpose { pattern: Some("paddock".to_string()), part: Some("pen".to_string()), ..Purpose::default() }))]);
}
