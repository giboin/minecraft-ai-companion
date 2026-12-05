//! The Rust companion bot: what `src/agent/agent.ts` and `main.js` are to the Node one. It starts its
//! body (the Node process that holds mineflayer), its own MindServer, and wires the layers together:
//! model, memory, monitor, engine and companion loop on this side, hands and bricks on the other.
//! Nothing is decided here: a message heard goes to the companion, what the companion says goes to the game.
//!
//! Not carried over from the Node bot: the eyes (`!look`), translation (`language`), speech (`speak`),
//! the browser viewer, and the providers that do not speak the OpenAI protocol.
mod chat;
mod ending;
mod history;
mod launch;
mod mindserver;
mod model;
mod profile;
mod settings;

use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::Duration;

use anyhow::{anyhow, bail, Context as _, Result};
use base64::Engine as _;
use bridge::{Access, BodyEvent, BodySkills, BodyWorld, EndingKind, Incoming, Link, Port, ToBody};
use companion::brain::{ChatModel, ChatTurn};
use companion::companion::{Companion, CompanionOptions, ConversationLog};
use companion::decider::Decider;
use companion::embeddings::{create_ranker, Ranker, RankerOptions};
use companion::memory::{Memory, MemoryOptions};
use companion::monitor::monitor::{Context, ErrorCode, Monitor, MonitorOptions, MonitorPayload, MonitorWarningCode};
use companion::monitor::trace::Trace;
use companion::monitor::watchdog::Sample;
use companion::observer::ObserverEvent;
use companion::progress::ProgressLines;
use companion::wiki::{create_wiki, Wiki, WikiOptions};
use indexmap::IndexMap;
use serde_json::{json, Value};
use tasks::patterns::library::{library_in, load_library};
use tokio::sync::mpsc::UnboundedReceiver;
use vocab::game_data::DumpedGameData;
use vocab::{Containers, GameData, Position, Seed, Skills, WorldView};

use crate::history::{History, HistoryOptions};
use crate::mindserver::{Ask, MindServer, Tell};
use crate::model::OpenAiModel;
use crate::settings::{names, truthy, Args};

impl ConversationLog for History {
    fn memory(&self) -> String {
        History::memory(self)
    }
    fn add(&self, name: &str, content: &str) {
        History::add(self, name, content);
    }
    fn get_history(&self) -> Vec<ChatTurn> {
        History::get_history(self)
    }
    fn save(&self) {
        History::save(self);
    }
}

fn main() {
    let args = match settings::parse_args(std::env::args().skip(1)) {
        Ok(args) => args,
        Err(said) => {
            eprintln!("{said}");
            std::process::exit(2);
        }
    };
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("the runtime of the bot");
    // Everything of the bot lives on this thread (`Rc`, `RefCell`): its tasks are the local set's.
    let local = tokio::task::LocalSet::new();
    let said = runtime.block_on(local.run_until(run(args))).unwrap_err();
    // Nothing was promised to anyone yet: a bot that could not start is not started again.
    eprintln!("The bot could not start: {said:#}");
    std::process::exit(2);
}

/// What the game's chat and the clients are told with: the bot's own little port on the body.
#[derive(Clone)]
struct Voice {
    link: Link,
    server: MindServer,
    only_chat_with: Rc<Vec<String>>,
    chat_ingame: bool,
}

impl Voice {
    /// `openChat` of the Node bot: to the players it listens to when there are some, to everyone otherwise.
    fn say(&self, message: &str) {
        let line = chat::one_line(message);
        if !self.only_chat_with.is_empty() {
            for username in self.only_chat_with.iter() {
                self.tell("whisper", vec![json!(username), json!(line)]);
            }
            return;
        }
        if self.chat_ingame {
            self.tell("chat", vec![json!(line)]);
        }
        self.server.tell(Tell::Output(line));
    }

    fn tell(&self, method: &str, args: Vec<Value>) {
        // Asked and waited for, so that two lines reach the game in the order they were said.
        if let Err(err) = self.link.ask(Port::Bot, method, args) {
            eprintln!("Could not {method}: {err:#}");
        }
    }
}

/// Only returns when the bot could not start; once it runs, it ends through `ending::end`.
async fn run(args: Args) -> Result<std::convert::Infallible> {
    let mut args = args;
    let root = launch::find_root(args.root.clone())?;
    // A profile named on the command line is a path from where the command was typed, not from the repository we move to.
    if let Some(profile) = &args.profile {
        args.profile = Some(std::path::absolute(profile)?.to_string_lossy().into_owned());
    }
    ending::launched_from(std::env::current_dir()?);
    // The Node bot is always started from the repository: `./bots`, `./profiles` and the paths in a profile are read from there.
    std::env::set_current_dir(&root)?;

    let launch::Body { link, settings: read, mut incoming, child: _child } = launch::start_body(&root).await?;
    let mut settings = settings::overridden(read, &args, &|key| std::env::var(key).ok());

    // A client that changed the settings hands the profile over inside them; otherwise it is a file.
    let profile = match settings.get("profile") {
        Some(Value::Object(given)) => profile::merged(&root, given.clone(), &text_of(&settings, "base_profile"))?,
        _ => {
            let path = names(settings.get("profiles")).into_iter().next().ok_or_else(|| anyhow!("no profile: give --profile, or list one in settings.js"))?;
            profile::load(&root, Path::new(&path), &text_of(&settings, "base_profile"))?
        }
    };
    let name = profile::text(&profile, "name").trim().to_string();
    println!("Initializing agent {name}...");
    if let Some(problem) = profile::name_problem(&name) {
        bail!("{problem}");
    }
    settings.insert("profile".to_string(), Value::Object(profile.clone()));
    let load_memory = truthy(settings.get("load_memory"));

    let port = settings.get("mindserver_port").and_then(|port| port.as_u64().or_else(|| port.as_str()?.parse().ok())).unwrap_or(8080);
    let (server, mut asked) = mindserver::start(&name, u16::try_from(port).context("mindserver_port is not a port")?, &root, json!(settings))?;
    let started_with = json!(settings);

    // From here on the bot has a name and a journal: an end is written down, and may be followed by another life.
    ending::begin(&root, &name);
    bridge::on_lost(|_| ending::end(1));
    let bot_dir = PathBuf::from(format!("./bots/{name}"));

    // As early as the name is known: a failure while logging in is recorded too.
    let monitor = Rc::new(Monitor::new(MonitorOptions {
        path: Some(bot_dir.join("events.jsonl")),
        broadcast: Some(Box::new({
            let server = server.clone();
            move |record| {
                server.tell(Tell::Event(serde_json::to_value(record)?));
                Ok(())
            }
        })),
        now: None,
    }));
    monitor.guard_process();
    monitor.begin(load_memory);

    let choice = model::select_api(profile.get("model").unwrap_or(&Value::Null))?;
    let chat_model = Rc::new(OpenAiModel::new(&choice, &root)?);
    let lm_studio = (chat_model.api == "lmstudio").then(|| chat_model.base_url.clone());
    let chat_model: Rc<dyn ChatModel> = chat_model;

    let logs = truthy(settings.get("log_all_prompts")).then(|| bot_dir.join("logs"));
    let history = History::new(HistoryOptions {
        dir: bot_dir.clone(),
        name: name.clone(),
        model: chat_model.clone(),
        saving_memory: profile::text(&profile, "saving_memory"),
        max_messages: settings.get("max_messages").and_then(|max| max.as_u64().or_else(|| max.as_str()?.parse().ok())).map(|max| max as usize),
        log: logs.clone().map(|dir| -> history::PromptLog { Box::new(move |prompt, turns, answer, tag| save_log(&dir, prompt, turns, answer, tag)) }),
    });
    if load_memory {
        history.load();
    }

    let memory = Rc::new(Memory::new(bot_dir.join("companion.json"), MemoryOptions { chests_open: settings.get("bot_takes_from_chests") != Some(&Value::Bool(false)) }));
    let access = |memory: &Memory| {
        let (rules, chests_open) = memory.access();
        Access { rules, chests_open }
    };
    for unported in ["speak", "render_bot_view"] {
        if truthy(settings.get(unported)) {
            eprintln!("The setting \"{unported}\" is the Node bot's: the Rust bot leaves it aside.");
        }
    }
    if !matches!(text_of(&settings, "language").as_str(), "" | "en" | "english") {
        eprintln!("The Rust bot does not translate: it reads and writes the chat as it is, whatever \"language\" says.");
    }

    println!("{name} logging into minecraft...");
    link.send(&ToBody::Init { name: name.clone(), modes: profile.get("modes").cloned(), settings: settings.clone(), own_blocks: memory.own_blocks(), access: access(&memory) })?;

    // Until the bot stands in the world there is nothing to wire: the body logs in, or says why it could not.
    let (version, game_data) = loop {
        match incoming.recv().await {
            Some(Incoming::Spawned { version, game_data }) => break (version, game_data),
            Some(Incoming::Event(BodyEvent::Ending { kind, message, code })) => {
                let (error, said) = match kind {
                    EndingKind::Disconnected => (ErrorCode::Disconnected, format!("could not join the game: {message}")),
                    _ => (ErrorCode::Killed, message),
                };
                monitor.error(error, &said, None);
                finish(&monitor, &history, code);
            }
            Some(Incoming::Event(BodyEvent::BotError { message })) => {
                monitor.error(ErrorCode::BotError, &format!("connection error while logging in: {message}"), None);
                eprintln!("[LoginGuard] Connection Error: {message}");
            }
            Some(Incoming::Event(_)) => {}
            Some(Incoming::Closed(why)) => {
                monitor.error(ErrorCode::Killed, &format!("the body ended before the bot was in the game: {why}"), None);
                finish(&monitor, &history, 1);
            }
            None => {
                monitor.error(ErrorCode::Killed, "the line to the body is gone", None);
                finish(&monitor, &history, 1);
            }
        }
    };
    println!("{name} spawned.");
    server.set_in_game(true);
    let voice = Voice { link: link.clone(), server: server.clone(), only_chat_with: Rc::new(names(settings.get("only_chat_with"))), chat_ingame: settings.get("chat_ingame") != Some(&Value::Bool(false)) };
    // Set skin for profile, requires Fabric Tailor. (https://modrinth.com/mod/fabrictailor)
    let skin = profile.get("skin").and_then(|skin| Some(format!("/skin set URL {} {}", skin.get("model")?.as_str()?, skin.get("path")?.as_str()?)));
    voice.tell("chat", vec![json!(skin.unwrap_or_else(|| "/skin clear".to_string()))]);

    let data: Rc<dyn GameData> = Rc::new(DumpedGameData::from_value(game_data).context("the body sent game data this bot cannot read")?);
    let library = load_library(&library_in(&root), &*data);
    for rejected in &library.rejected {
        eprintln!("Pattern {} left out: {}", rejected.file, rejected.problems.iter().map(|problem| format!("{} {}", problem.path, problem.message)).collect::<Vec<_>>().join("; "));
    }
    let world: Rc<dyn WorldView> = Rc::new(BodyWorld::new(link.clone()));
    let skills: Rc<dyn Skills> = Rc::new(BodySkills::new(link.clone()));

    // The body answers "may this be taken out of that chest?" in the middle of a gesture, from the rules it is kept told of.
    memory.on_rules_changed({
        let (link, memory) = (link.clone(), Rc::downgrade(&memory));
        move || {
            if let Some(memory) = memory.upgrade() {
                let (rules, chests_open) = memory.access();
                if let Err(err) = link.send(&ToBody::Access { access: Access { rules, chests_open } }) {
                    eprintln!("The body could not be told of the new rules on chests: {err:#}");
                }
            }
        }
    });

    // The pages are shared by the bots: what the wiki says does not depend on who asks.
    let wiki: Option<Rc<dyn Wiki>> = (settings.get("wiki") != Some(&Value::Bool(false))).then(|| {
        // Which sections of a page answer a question is told by meaning when the chat model is served by LM Studio,
        // which serves an embedding model too; anywhere else by the words they share.
        let rank = lm_studio.map(|base_url| -> Rc<dyn Ranker> {
            let model = profile.get("embedding_model").and_then(Value::as_str).unwrap_or("text-embedding-nomic-embed-text-v1.5").to_string();
            Rc::new(create_ranker(RankerOptions { base_url, model, ..RankerOptions::default() }))
        });
        Rc::new(create_wiki(WikiOptions { dir: Some(PathBuf::from("./bots/_wiki")), fetch: None, now: None, timeout_ms: None, rank })) as Rc<dyn Wiki>
    });

    let progress_lines = profile.get("progress_lines").and_then(|lines| match serde_json::from_value::<ProgressLines>(lines.clone()) {
        Ok(lines) => Some(lines),
        Err(err) => {
            eprintln!("The progress_lines of the profile are left aside: {err}");
            None
        }
    });
    let companion = Companion::new(CompanionOptions {
        name: name.clone(),
        data,
        world,
        skills,
        memory: memory.clone(),
        seed: seed_tools(&settings, &version),
        history: history.clone(),
        model: chat_model.clone(),
        // On unless the profile says no, and only with a model whose first token can be read.
        decider: if profile.get("decider") == Some(&Value::Bool(false)) { None } else { Decider::for_model(chat_model.clone()) },
        wiki,
        template: profile::text(&profile, "companion"),
        persona: profile::text(&profile, "persona"),
        patterns: Some(library.patterns),
        progress_lines,
        say: Rc::new({
            let voice = voice.clone();
            move |message| voice.say(message)
        }),
        log_prompt: logs.map(|dir| -> companion::brain::BrainLog { Box::new(move |system, turns, answer| save_log(&dir, system, turns, answer, "companion")) }),
        // The monitor journals every event and sends it on to the MindServer (scripts/ask.ts).
        observe: Some(Rc::new({
            let monitor = monitor.clone();
            move |event: &ObserverEvent| monitor.observe(event.clone())
        })),
        report_timeout_ms: None,
        sleep: None,
        now: None,
    });
    companion.start(load_memory);
    watch(&monitor, &companion, &link);

    if load_memory {
        println!("{name} resumed after a restart.");
    } else if let Some(message) = settings.get("init_message").and_then(Value::as_str).filter(|message| !message.is_empty()) {
        let (companion, message) = (companion.clone(), message.to_string());
        tokio::task::spawn_local(async move { companion.on_game_event(&message).await });
    } else {
        voice.say(&format!("Hello world! I am {name}"));
    }
    server.set_ready(true);

    let bot = Bot { name, companion, monitor, history, memory, voice, link, server, started_with, version, allow_vision: truthy(settings.get("allow_vision")) };
    bot.live(&mut incoming, &mut asked).await
}

/// The bot, once it is in the game: everything the loop of events hands things to.
struct Bot {
    name: String,
    companion: Rc<Companion>,
    monitor: Rc<Monitor>,
    history: Rc<History>,
    memory: Rc<Memory>,
    voice: Voice,
    link: Link,
    server: MindServer,
    /// The settings this life began with: a restart only hands over the ones a client changed.
    started_with: Value,
    version: String,
    allow_vision: bool,
}

impl Bot {
    async fn live(&self, incoming: &mut UnboundedReceiver<Incoming>, asked: &mut UnboundedReceiver<Ask>) -> ! {
        let mut second = tokio::time::interval(Duration::from_secs(1));
        second.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let reading_state = Rc::new(Cell::new(false));
        loop {
            tokio::select! {
                told = incoming.recv() => match told {
                    Some(Incoming::Event(event)) => self.told(event),
                    Some(Incoming::Spawned { .. }) => {}
                    Some(Incoming::Closed(why)) => {
                        self.monitor.error(ErrorCode::Killed, &format!("the body is gone: {why}"), None);
                        finish(&self.monitor, &self.history, 1)
                    }
                    None => finish(&self.monitor, &self.history, 1),
                },
                Some(ask) = asked.recv() => self.asked(ask),
                _ = second.tick() => self.tell_state(&reading_state),
                _ = tokio::signal::ctrl_c() => {
                    // Stopped by whoever started it: the conversation is kept, nothing starts again.
                    finish(&self.monitor, &self.history, 0)
                }
            }
        }
    }

    /// Entry point for a message from a player, in game or from a client of the MindServer.
    fn heard(&self, username: &str, message: &str) {
        if !chat::heard(&self.name, &self.voice.only_chat_with, username, message) {
            return;
        }
        println!("{} received message from {username} : {message}", self.name);
        if self.allow_vision && message.trim().to_lowercase().starts_with("!look") {
            self.voice.say("I have no eyes here: !look is the Node bot's.");
            self.monitor.observe(ObserverEvent::Settled);
            return;
        }
        // Each message is its own task, as each was its own promise: the companion queues them itself.
        let (companion, username, message) = (self.companion.clone(), username.to_string(), message.to_string());
        tokio::task::spawn_local(async move { companion.on_player_message(&username, &message).await });
    }

    fn told(&self, event: BodyEvent) {
        match event {
            BodyEvent::Chat { username, message, .. } => self.heard(&username, &message),
            BodyEvent::Death { at, dimension, message } => {
                println!("Agent died:  {message}");
                self.monitor.warn(MonitorWarningCode::Died, &message);
                let description = format!(
                    "You died at x: {:.0}, y: {:.0}, z: {:.0} in the {dimension} with the final message: '{message}'. You have respawned and what you carried was dropped where you died. Any task in progress starts again afterwards.",
                    at.x.round(),
                    at.y.round(),
                    at.z.round()
                );
                let at = Position { x: at.x.floor() as i64, y: at.y.floor() as i64, z: at.z.floor() as i64 };
                let companion = self.companion.clone();
                tokio::task::spawn_local(async move { companion.on_death(at, &description).await });
            }
            BodyEvent::Narrate { message } => self.voice.say(&message),
            BodyEvent::History { name, content } => self.history.add(&name, &content),
            BodyEvent::Trace { trace } => match serde_json::from_value::<Trace>(trace) {
                Ok(trace) => self.monitor.trace(trace),
                Err(err) => eprintln!("A trace of the body was not understood: {err}"),
            },
            // Each chest the bot opens tells it what it holds.
            BodyEvent::ContainerSeen { seen } => self.memory.opened(seen),
            BodyEvent::ContainerGone { at, dimension } => self.memory.gone(at, &dimension),
            // What the bot put down stays its own across restarts: it may break it again.
            BodyEvent::OwnBlocks { keys } => self.memory.save_own_blocks(&keys),
            // Told to the `mine` call that began the tree, by the line itself.
            BodyEvent::Felled { .. } => {}
            BodyEvent::BotError { message } => {
                eprintln!("Error event! {message}");
                self.monitor.error(ErrorCode::BotError, &message, None);
            }
            BodyEvent::Ending { kind, message, code } => {
                match kind {
                    EndingKind::Restart => self.monitor.record(MonitorPayload::Restart { reason: message.clone() }),
                    EndingKind::Disconnected => self.monitor.error(ErrorCode::Disconnected, &message, None),
                    EndingKind::Killed => self.monitor.error(ErrorCode::Killed, &message, None),
                }
                self.history.add("system", &message);
                finish(&self.monitor, &self.history, code)
            }
        }
    }

    fn asked(&self, ask: Ask) {
        match ask {
            Ask::Message { from, message } => self.heard(&from, &message),
            Ask::Restart => {
                let reason = "Restart requested by the MindServer.";
                println!("Restarting agent: {}", self.name);
                self.monitor.record(MonitorPayload::Restart { reason: reason.to_string() });
                self.history.add("system", reason);
                let settings = self.server.shared.settings.lock().unwrap().clone();
                if settings != self.started_with {
                    ending::settings_for_next_life(settings.to_string());
                }
                self.voice.tell("chat", vec![json!("Exiting.")]);
                finish(&self.monitor, &self.history, 1)
            }
            Ask::Stop => finish(&self.monitor, &self.history, 0),
            Ask::Texture { name, reply } => {
                let (link, version) = (self.link.clone(), self.version.clone());
                tokio::task::spawn_local(async move {
                    let found = link.run(Port::Bot, "texture", vec![json!(name), json!(version)]).await.ok();
                    let png = found.as_ref().and_then(Value::as_str).and_then(|text| base64::engine::general_purpose::STANDARD.decode(text).ok());
                    // Whoever asked may have stopped waiting.
                    let _ = reply.send(png);
                });
            }
        }
    }

    /// What the clients that listen show of the bot, every second: read from the body only while someone listens.
    fn tell_state(&self, reading: &Rc<Cell<bool>>) {
        if !self.server.shared.listened.load(std::sync::atomic::Ordering::Relaxed) || reading.replace(true) {
            return;
        }
        let (link, server, reading) = (self.link.clone(), self.server.clone(), reading.clone());
        tokio::task::spawn_local(async move {
            let state = link.run(Port::Bot, "fullState", vec![]).await.unwrap_or_else(|err| json!({ "error": format!("{err:#}") }));
            server.tell(Tell::State(state));
            reading.set(false);
        });
    }
}

/// `cleanKill` of the Node bot, for what is this side's: the conversation saved, the exit journalled.
fn finish(monitor: &Monitor, history: &History, code: i32) -> ! {
    history.save();
    monitor.exit(code);
    ending::end(code)
}

/// Let the monitor look at the bot every couple of seconds (see `watch` in agent.ts).
fn watch(monitor: &Rc<Monitor>, companion: &Rc<Companion>, link: &Link) {
    let sample = {
        let link = link.clone();
        move || link.ask(Port::Bot, "sample", vec![]).ok().filter(|sample| !sample.is_null())
    };
    let position = |sample: &Value| serde_json::from_value::<Position>(sample.get("at")?.clone()).ok();
    let number = |sample: &Value, key: &str| sample.get(key).and_then(Value::as_f64);
    monitor.start_sampling(
        {
            let (sample, companion) = (sample.clone(), companion.clone());
            move || {
                let sample = sample()?;
                Some(Sample {
                    now: companion::js::now(),
                    at: position(&sample)?,
                    health: number(&sample, "health").unwrap_or(0.0),
                    food: number(&sample, "food").unwrap_or(0.0),
                    air: number(&sample, "air").unwrap_or(20.0),
                    busy: companion.current_task().is_some(),
                    carried: sample.get("carried").and_then(Value::as_i64),
                    walking: Some(sample.get("walking").is_some_and(|walking| !walking.is_null())),
                    lag: None,
                })
            }
        },
        {
            let companion = companion.clone();
            move || {
                let sample = sample()?;
                let text = |key: &str| sample.get(key).and_then(Value::as_str).map(str::to_string);
                Some(Context {
                    at: position(&sample),
                    health: number(&sample, "health"),
                    food: number(&sample, "food"),
                    air: number(&sample, "air"),
                    dimension: text("dimension"),
                    task: companion.current_task(),
                    doing: text("doing"),
                    keys: sample.get("keys").and_then(|keys| serde_json::from_value::<Vec<String>>(keys.clone()).ok()).filter(|keys| !keys.is_empty()),
                    walking: text("walking"),
                })
            }
        },
        None,
    );
    if let Some(task) = companion.current_task() {
        monitor.warn(MonitorWarningCode::ResumedMidTask, &format!("the process restarted in the middle of {}", serde_json::to_string(&task).unwrap_or_default()));
    }
}

/// What the world's seed tells, when the player turned it on and gave the seed: the server does not
/// tell a client the seed, so it is read as given in the settings. A failure leaves the bot without
/// the tools, never without the game.
fn seed_tools(settings: &IndexMap<String, Value>, version: &str) -> Option<Rc<dyn Seed>> {
    if !truthy(settings.get("seed_tools")) {
        return None;
    }
    let given = match settings.get("world_seed") {
        // A number written without quotes in settings.js has lost its last digits before it gets here: a seed is up to 19 of them.
        Some(Value::Number(number)) if number.as_i64().is_none_or(|n| n.unsigned_abs() > (1 << 53) - 1) => {
            eprintln!("world_seed was written as a number and is too large for one: the seed tools stay off. Write it between quotes, as text.");
            return None;
        }
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::String(text)) => text.clone(),
        _ => String::new(),
    };
    let Some(seed) = seed::parse_seed(&given) else {
        eprintln!("seed_tools is on but world_seed is empty: the seed tools stay off.");
        return None;
    };
    let structures = seed::open_world(seed, version);
    if structures.is_none() {
        eprintln!("The structure rules know no version as old as {version}: only slime chunks can be found.");
    }
    Some(seed::create_seed(seed, structures))
}

fn text_of(settings: &IndexMap<String, Value>, key: &str) -> String {
    settings.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// Write a prompt and its answer to bots/<name>/logs when `log_all_prompts` is on (`saveLog` of the Node bot's prompter).
fn save_log(dir: &Path, prompt: &str, turns: &[ChatTurn], answer: &str, tag: &str) {
    let timestamp = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true).replace([':', '.'], "-");
    let conversation = serde_json::to_string_pretty(turns).unwrap_or_default();
    let entry = format!("[{timestamp}] \nPrompt:\n{prompt}\n\nConversation:\n{conversation}\n\nResponse:\n{answer}\n\n");
    let written = std::fs::create_dir_all(dir).and_then(|()| {
        use std::io::Write;
        std::fs::OpenOptions::new().create(true).append(true).open(dir.join(format!("{tag}_{timestamp}.txt")))?.write_all(entry.as_bytes())
    });
    if let Err(err) = written {
        eprintln!("Could not write the prompt log: {err}");
    }
}
