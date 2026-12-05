//! The messages between the Rust bot and its body, one JSON object per line on a local socket.
//! `body/protocol.ts` describes the same messages: a change here is a change there.
//!
//! The Rust side leads: it starts the body, tells it who it is (`Init`), then calls the ports.
//! The body answers each call once (`Result`) and tells what happens to it unasked (`Event`).
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use vocab::{AccessRule, ContainerSeen, Position, Stump};

/// The ports a call may address: the two of `adapter.ts`, and the little the bot itself is asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Port {
    World,
    Skills,
    Bot,
}

/// What `chests.ts` needs to say whether an item may be taken out of a container.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Access {
    pub rules: Vec<AccessRule>,
    pub chests_open: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ToBody {
    /// Sent once, in answer to `Hello`: the body then logs in.
    #[serde(rename_all = "camelCase")]
    Init {
        name: String,
        /// The `modes` of the profile: Mindcraft's reflexes, on or off.
        modes: Option<Value>,
        /// The settings as the Rust side wants them (what the command line overrode).
        settings: IndexMap<String, Value>,
        /// The blocks the bot put down in earlier lives, "x,y,z".
        own_blocks: Vec<String>,
        access: Access,
    },
    /// The rules on chests changed.
    Access { access: Access },
    Call { id: u64, port: Port, method: String, args: Vec<Value> },
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum FromBody {
    /// First message: the settings of `settings.js`, which only Node can read.
    Hello { token: String, settings: IndexMap<String, Value> },
    /// The bot is in the game: its version, and the game data of that version.
    #[serde(rename_all = "camelCase")]
    Spawned { version: String, game_data: Value },
    Result {
        id: u64,
        ok: bool,
        #[serde(default)]
        value: Value,
        #[serde(default)]
        error: String,
    },
    Event { event: BodyEvent },
}

/// Where the bot died, as the game tells it: not yet rounded to a block.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Spot {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EndingKind {
    Disconnected,
    Killed,
    Restart,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BodyEvent {
    Chat { username: String, message: String, whisper: bool },
    /// The bot died: where, and the message of the game.
    Death { at: Spot, dimension: String, message: String },
    /// A reflex of Mindcraft has something to say in chat ("Picking up item!").
    Narrate { message: String },
    /// Something the conversation should remember (a gesture that timed out).
    History { name: String, content: String },
    /// What the hands and the bricks did, for the monitor: a `Trace` of `bricks/trace.ts`, as it came.
    Trace { trace: Value },
    ContainerSeen { seen: ContainerSeen },
    ContainerGone { at: Position, dimension: String },
    /// The blocks the bot owns changed: the whole list, to be saved.
    OwnBlocks { keys: Vec<String> },
    /// A tree was begun by the `mine` call `call`.
    Felled { call: u64, stump: Stump },
    /// An error of the connection to the game that the bot survives.
    BotError { message: String },
    /// The body is about to exit: `code` as the Node bot's `cleanKill`.
    Ending { kind: EndingKind, message: String, code: i32 },
}
