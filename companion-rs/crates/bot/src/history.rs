//! The conversation window and its rolling summary, kept in `bots/<name>/memory.json`: the Rust
//! counterpart of Mindcraft's `History` (`src/agent/history.js`) and of the one prompt of the
//! `Prompter` that is plain text, the summary. Same file, same shape: either bot reads the other's.
use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::rc::{Rc, Weak};

use companion::brain::{ChatModel, ChatTurn, Role};
use serde_json::{json, Value};

/// Number of messages taken out of the window and folded into the summary at once: chunking
/// keeps the calls to the model few and the summary better.
const SUMMARY_CHUNK_SIZE: usize = 5;
const MEMORY_LIMIT: usize = 500;

/// Told a prompt, its turns, the answer and what the call was for.
pub type PromptLog = Box<dyn Fn(&str, &[ChatTurn], &str, &str)>;

pub struct HistoryOptions {
    /// `bots/<name>`.
    pub dir: PathBuf,
    pub name: String,
    pub model: Rc<dyn ChatModel>,
    /// The `saving_memory` prompt of the profile.
    pub saving_memory: String,
    /// Maximum number of messages kept in the window before a chunk is summarised; none: never.
    pub max_messages: Option<usize>,
    /// Told of every prompt and its answer, for `log_all_prompts`.
    pub log: Option<PromptLog>,
}

pub struct History {
    options: HistoryOptions,
    turns: RefCell<Vec<ChatTurn>>,
    memory: RefCell<String>,
    /// The summary runs in the background, one at a time: a player waits for no summary before
    /// being answered, and two summaries never start from the same old notes.
    summarizing: Cell<bool>,
    /// Bumped by `clear`, so that a summary of turns that are gone is dropped.
    generation: Cell<u64>,
    full_history: RefCell<Option<PathBuf>>,
    me: Weak<History>,
}

/// `stringifyTurns` of `utils/text.js`.
pub fn stringify_turns(turns: &[ChatTurn]) -> String {
    let mut text = String::new();
    for turn in turns {
        match turn.role {
            Role::Assistant => text.push_str(&format!("\nYour output:\n{}", turn.content)),
            Role::System => text.push_str(&format!("\nSystem output: {}", turn.content)),
            Role::User => text.push_str(&format!("\nUser input: {}", turn.content)),
        }
    }
    text.trim().to_string()
}

impl History {
    pub fn new(options: HistoryOptions) -> Rc<History> {
        let _ = std::fs::create_dir_all(options.dir.join("histories"));
        Rc::new_cyclic(|me| History { options, turns: RefCell::default(), memory: RefCell::default(), summarizing: Cell::new(false), generation: Cell::new(0), full_history: RefCell::default(), me: me.clone() })
    }

    fn path(&self) -> PathBuf {
        self.options.dir.join("memory.json")
    }

    pub fn memory(&self) -> String {
        self.memory.borrow().clone()
    }

    pub fn get_history(&self) -> Vec<ChatTurn> {
        self.turns.borrow().clone()
    }

    pub fn add(&self, name: &str, content: &str) {
        let turn = if name == "system" {
            ChatTurn::new(Role::System, content)
        } else if name != self.options.name {
            ChatTurn::new(Role::User, format!("{name}: {content}"))
        } else {
            ChatTurn::new(Role::Assistant, content)
        };
        self.turns.borrow_mut().push(turn);
        // Saved at once: a crash between two answers must not lose what happened in between.
        self.save();
        self.summarize_overflow();
    }

    /// Fold the oldest turns into the summary once the window is full. They stay in the window
    /// until their summary is written, so the model never loses sight of them in between; turns
    /// that arrive meanwhile are only appended, which keeps the indices of the chunk valid.
    fn summarize_overflow(&self) {
        let Some(max) = self.options.max_messages else { return };
        let (chunk, size) = {
            let turns = self.turns.borrow();
            if self.summarizing.get() || turns.len() < max || turns.is_empty() {
                return;
            }
            let mut size = SUMMARY_CHUNK_SIZE.min(turns.len());
            // the window must go on starting with a system or user message
            while size < turns.len() && turns[size].role == Role::Assistant {
                size += 1;
            }
            (turns[..size].to_vec(), size)
        };
        let Some(me) = self.me.upgrade() else { return };
        let generation = self.generation.get();
        self.summarizing.set(true);
        tokio::task::spawn_local(async move {
            let summarised = me.summarize(&chunk).await;
            if summarised && generation == me.generation.get() {
                me.turns.borrow_mut().drain(..size);
                me.save();
                me.append_full_history(&chunk);
            }
            // Failed: the turns stay in the window, and the next message tries again.
            me.summarizing.set(false);
            if summarised && generation == me.generation.get() {
                me.summarize_overflow();
            }
        });
    }

    async fn summarize(&self, turns: &[ChatTurn]) -> bool {
        println!("Storing memories...");
        let prompt = self.options.saving_memory.replace("$NAME", &self.options.name).replace("$MEMORY", &self.memory.borrow()).replace("$TO_SUMMARIZE", &stringify_turns(turns));
        let answer = match self.options.model.send_request(&[], &prompt).await {
            Ok(answer) => answer,
            Err(err) => {
                eprintln!("Failed to summarize history: {err:#}");
                return false;
            }
        };
        if let Some(log) = &self.options.log {
            log(&prompt, turns, &answer, "memSaving");
        }
        let mut memory = match answer.split_once("</think>") {
            Some((_, after)) => after.to_string(),
            None => answer,
        };
        if memory.chars().count() > MEMORY_LIMIT {
            memory = memory.chars().take(MEMORY_LIMIT).collect();
            memory.push_str("...(Memory truncated to 500 chars. Compress it more next time)");
        }
        println!("Memory updated to: {memory}");
        *self.memory.borrow_mut() = memory;
        true
    }

    fn append_full_history(&self, chunk: &[ChatTurn]) {
        let path = self.full_history.borrow_mut().get_or_insert_with(|| self.options.dir.join("histories").join(format!("{}.json", chrono::Local::now().format("%Y-%m-%d_%H-%M-%S")))).clone();
        let mut stored: Vec<Value> = std::fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        stored.extend(chunk.iter().map(|turn| json!(turn)));
        if let Err(err) = std::fs::write(&path, serde_json::to_string_pretty(&stored).unwrap_or_default()) {
            eprintln!("Error writing {}'s full history file: {err}", self.options.name);
        }
    }

    pub fn save(&self) {
        let data = json!({ "memory": *self.memory.borrow(), "turns": *self.turns.borrow() });
        if let Err(err) = std::fs::write(self.path(), serde_json::to_string_pretty(&data).unwrap_or_default()) {
            eprintln!("Failed to save history: {err}");
        }
    }

    /// Read back after a crash; a normal launch starts with an empty conversation.
    pub fn load(&self) {
        let Ok(text) = std::fs::read_to_string(self.path()) else {
            println!("No memory file found.");
            return;
        };
        match serde_json::from_str::<Value>(&text) {
            Ok(data) => {
                *self.memory.borrow_mut() = data["memory"].as_str().unwrap_or_default().to_string();
                *self.turns.borrow_mut() = serde_json::from_value(data["turns"].clone()).unwrap_or_default();
                println!("Loaded memory: {}", self.memory.borrow());
            }
            Err(err) => eprintln!("Failed to load history: {err}"),
        }
    }

    // Mindcraft's `!clearChat`, which the companion has no command for yet: kept with the rest of the history.
    #[allow(dead_code)]
    pub fn clear(&self) {
        self.generation.set(self.generation.get() + 1);
        self.turns.borrow_mut().clear();
        self.memory.borrow_mut().clear();
    }
}
