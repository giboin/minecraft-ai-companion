// The single model behind everything the bot does.
//
//   State      what the bot perceives, as plain data
//   Condition  a question asked to a state; a goal is a condition to make true
//   Action     one gesture, as plain data
//   Operator   what a kind of action helps with, needs, costs and changes (operators.rs)
//   Knowledge  what is known of the game once and for all: recipes, drops, mobs
//
// Everything here is plain data on purpose (tagged enums, no closures), so that the
// planner can copy a state, simulate on it, and never touch the game.
use std::cell::{OnceCell, RefCell};
use std::rc::Rc;

use indexmap::{IndexMap, IndexSet};
use serde::de::Error as _;
use serde::ser::SerializeMap;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use vocab::js;
use vocab::{Creatures, Position};

use crate::knowledge::Index;
use crate::perception::Relevant;

pub type Pos = Position;

/**
 * A number as `JSON.stringify` writes it: a whole one without a fraction (`4`, not `4.0`). The
 * distances of the model are `f64` and nearly always whole; what is written of a condition (a
 * verdict's detail) must read as the TypeScript writes it.
 */
fn js_number<S: Serializer>(value: &f64, serializer: S) -> Result<S::Ok, S::Error> {
    if value.fract() == 0.0 && value.abs() < 9.0e15 {
        serializer.serialize_i64(*value as i64)
    } else {
        serializer.serialize_f64(*value)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Threat {
    pub id: i64,
    pub kind: String,
    pub at: Pos,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSight {
    /** Null when the player is around but their exact place is not known. */
    pub at: Option<Pos>,
    #[serde(serialize_with = "js_number")]
    pub distance: f64,
}

/** Animals standing somewhere: grown ones and young ones. */
pub type Herd = Creatures;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub at: Pos,
    pub health: i64,
    /** Hunger bar, out of 20. */
    pub food: i64,
    /** Breath left, out of 20. */
    pub air: i64,
    /** How lit the spot where the bot stands is, 0 to 15. */
    pub light: i64,
    pub inventory: IndexMap<String, i64>,
    /** Content of the cells the goals talk about, by "x,y,z"; "air" for anything one can walk through. */
    pub cells: IndexMap<String, String>,
    /** What the goals ask of those cells, by "x,y,z": the blocks any of which will do. */
    pub wanted: IndexMap<String, Vec<String>>,
    /** The cells too bright for what is wanted there, by "x,y,z". Optional in TypeScript: empty here. */
    #[serde(default)]
    pub bright: IndexMap<String, bool>,
    /** Kinds of blocks and mobs in sight, with how far the nearest is (0 when unknown). Where exactly is the gesture's business. */
    pub visible: IndexMap<String, f64>,
    /** Crafting table and furnace close enough to be used. */
    pub stations: Vec<String>,
    /** Among them, those the bot put down itself and can take back. */
    pub placed: Vec<String>,
    /** Hostile mobs around. */
    pub threats: Vec<Threat>,
    /** Players in sight. */
    pub players: IndexMap<String, PlayerSight>,
    /** True when a chest is close enough to store into. */
    pub chest: bool,
    /** Containers known by heart that the bot may take from, with what they held of what the goals can need. */
    pub stocks: Vec<Stock>,
    /** Containers known by heart to store into, nearest first, for when none is close enough. */
    pub depots: Vec<Pos>,
    /** Counters the engine keeps for what leaves no trace in the world: items handed over, hops explored. */
    pub ledger: IndexMap<String, i64>,
    /** Planning only: set once waiting for neighbours has failed, to allow shoring a block up from the ground. */
    pub last_resort: bool,
    /** Planning only: kinds an exploration is expected to bring in sight. */
    pub assumed: Vec<String>,
    /** Animals standing at the spots the goals talk about, by `herd_key`: grown ones and young ones. */
    pub herds: IndexMap<String, Herd>,
    /** Grown animals of the kinds the goals talk about, in sight around the bot, wherever they stand. */
    pub animals: IndexMap<String, i64>,
    /** True when a long search far from here was agreed to: what is scarce may then be gone after. Optional in TypeScript: false here. */
    #[serde(default)]
    pub far: bool,
    /** The world the bot is in: "overworld", "the_nether", "the_end". */
    pub dimension: String,
    /** Portals known in this world, nearest first: the ones in sight and the ones remembered. Only looked up for a goal that asks for another world. */
    pub portals: Vec<Pos>,
}

/** A container the bot may take from: where it is, and what it held the last time it was opened. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stock {
    pub at: Pos,
    pub items: IndexMap<String, i64>,
}

/** `'self' | { pos } | { player }`, written the same. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    #[serde(rename = "self")]
    Itself,
    Pos(Pos),
    Player(String),
}

/** Who something is delivered to: `'chest' | { player }`, written the same. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Recipient {
    Chest,
    Player(String),
}

/** How many animals of a kind a condition counts at its spot. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Age {
    Grown,
    Young,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Atom {
    /** Hold `count` items among `items`; several names when any variant will do (any log). */
    Has { items: Vec<String>, count: i64 },
    /** The cell holds one of these blocks; "air" means it is empty. */
    Block { at: Pos, blocks: Vec<String> },
    /** A crafting table or a furnace stands close enough to be used. */
    Station { block: String },
    /** A block can be put in this cell: one of its six neighbours is solid. */
    Support { cell: Pos },
    /** The bot stands neither in this cell nor with its head in it. */
    Off { cell: Pos },
    /** One of these kinds of blocks or mobs is in sight. */
    Sees { what: Vec<String> },
    Near {
        to: Target,
        #[serde(serialize_with = "js_number")]
        within: f64,
    },
    /** No hostile mob within this distance of the bot. */
    Clear {
        #[serde(serialize_with = "js_number")]
        within: f64,
    },
    /** The spot where the bot stands is lit enough, or it has no torch to do anything about it. */
    Lit { min: i64 },
    /** This cell is out of the light, for what only holds there. Nothing brings it about: it is a matter of where one builds. */
    Dim { at: Pos },
    /** Not hungry: the hunger bar is at least this full. */
    Fed { min: i64 },
    /** Enough breath left. */
    Breath { min: i64 },
    /** The bot is in this world. */
    In { dimension: String },
    /** Healthy enough, or out of reach of any hostile mob. */
    Safe {
        health: i64,
        #[serde(serialize_with = "js_number")]
        within: f64,
    },
    /** `count` of `item` handed to a player or put in a chest, counted in the ledger under `key`. */
    Delivered { key: String, to: Recipient, item: String, count: i64 },
    /** That many exploration hops made, counted in the ledger under `key`. */
    Explored { key: String, hops: i64 },
    /** At least `count` animals of a kind stand within `within` blocks of a spot: of any age, or only the grown or the young ones. */
    Creatures {
        mob: String,
        at: Pos,
        #[serde(serialize_with = "js_number")]
        within: f64,
        count: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        of: Option<Age>,
    },
}

impl Atom {
    /** The `kind` of the atom, as it is written. */
    pub fn kind(&self) -> &'static str {
        match self {
            Atom::Has { .. } => "has",
            Atom::Block { .. } => "block",
            Atom::Station { .. } => "station",
            Atom::Support { .. } => "support",
            Atom::Off { .. } => "off",
            Atom::Sees { .. } => "sees",
            Atom::Near { .. } => "near",
            Atom::Clear { .. } => "clear",
            Atom::Lit { .. } => "lit",
            Atom::Dim { .. } => "dim",
            Atom::Fed { .. } => "fed",
            Atom::Breath { .. } => "breath",
            Atom::In { .. } => "in",
            Atom::Safe { .. } => "safe",
            Atom::Delivered { .. } => "delivered",
            Atom::Explored { .. } => "explored",
            Atom::Creatures { .. } => "creatures",
        }
    }
}

/**
 * `Atom | { kind: 'all', of }` in TypeScript. Here the atom is wrapped: code that only cares
 * about atoms matches on `Atom`, and `From<Atom>` makes a condition of one. Written as the
 * TypeScript writes it: the atom itself, or `{ "kind": "all", "of": [...] }`.
 */
#[derive(Debug, Clone, PartialEq)]
pub enum Condition {
    Atom(Atom),
    All(Vec<Condition>),
}

impl From<Atom> for Condition {
    fn from(atom: Atom) -> Self {
        Condition::Atom(atom)
    }
}

impl Serialize for Condition {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Condition::Atom(atom) => atom.serialize(serializer),
            Condition::All(of) => {
                let mut map = serializer.serialize_map(Some(2))?;
                map.serialize_entry("kind", "all")?;
                map.serialize_entry("of", of)?;
                map.end()
            }
        }
    }
}

impl<'de> Deserialize<'de> for Condition {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        if value.get("kind").and_then(serde_json::Value::as_str) == Some("all") {
            let of = value.get("of").cloned().ok_or_else(|| D::Error::missing_field("of"))?;
            return serde_json::from_value(of).map(Condition::All).map_err(D::Error::custom);
        }
        serde_json::from_value(value).map(Condition::Atom).map_err(D::Error::custom)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Action {
    /** `recipe` is a line of `Knowledge::recipes`. */
    Craft { recipe: usize, times: i64 },
    Mine { block: String, item: String, count: i64 },
    Smelt { output: String, input: String, count: i64, fuel: String, fuel_count: i64 },
    /** `weapon` is the one to hold first, null to go with what is carried. */
    Hunt { mob: String, item: String, count: i64, weapon: Option<String> },
    /** `key` is set when the hop itself is what was asked for. */
    Explore { what: Vec<String>, key: Option<String> },
    /** Dig for ore that is found around `level`. */
    Prospect { what: Vec<String>, level: i64 },
    Place { block: String, at: Pos },
    Dig { at: Pos },
    /** Put a crafting table or a furnace down next to the bot; where exactly is settled on the spot. */
    Put { block: String },
    /** Take back a station the bot put down. */
    Collect { block: String },
    Move {
        to: Target,
        #[serde(serialize_with = "js_number")]
        within: f64,
    },
    Give { key: String, player: String, item: String, count: i64 },
    /** `at`: the container to walk to, null for those around. */
    Store { key: String, item: String, count: i64, at: Option<Pos> },
    /** Take up to `count` of `item` out of the container at `at`. */
    Take { item: String, count: i64, at: Pos },
    /**
     * Brick 4, use an item on a block. `use` is a line of the knowledge table (a hoe on earth,
     * a bucket on water...); `at` is the cell that changes, null when the nearest block of
     * the right kind will do.
     */
    Use { r#use: usize, at: Option<Pos> },
    /** Brick 7, use an item on creatures, until `count` more of `item` is held. `use` is a line of the knowledge table. */
    UseOnEntity { r#use: usize, item: String, count: i64 },
    /** Brick 9, use what is in hand: eat. */
    Consume { item: String, times: i64 },
    Surface,
    /** Walk into the portal at `portal` and come out in `dimension`. */
    Cross { portal: Pos, dimension: String },
    Fight {
        #[serde(serialize_with = "js_number")]
        within: f64,
    },
    Flee {
        #[serde(serialize_with = "js_number")]
        distance: f64,
    },
    /** Lead grown animals of a kind to a spot, their food in hand, until `total` of them stand there. */
    Herd {
        mob: String,
        at: Pos,
        #[serde(serialize_with = "js_number")]
        within: f64,
        count: i64,
        total: i64,
    },
    /** Feed grown animals at a spot two by two: one young per pair. */
    Breed {
        mob: String,
        at: Pos,
        #[serde(serialize_with = "js_number")]
        within: f64,
        pairs: i64,
    },
}

/** The kind of an action (`Action['op']`), in the order of the operators. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Op {
    Craft,
    Mine,
    Smelt,
    Hunt,
    Explore,
    Prospect,
    Place,
    Put,
    Collect,
    Dig,
    Move,
    Give,
    Store,
    Take,
    Use,
    UseOnEntity,
    Consume,
    Surface,
    Cross,
    Fight,
    Flee,
    Herd,
    Breed,
}

impl Op {
    pub fn as_str(self) -> &'static str {
        match self {
            Op::Craft => "craft",
            Op::Mine => "mine",
            Op::Smelt => "smelt",
            Op::Hunt => "hunt",
            Op::Explore => "explore",
            Op::Prospect => "prospect",
            Op::Place => "place",
            Op::Put => "put",
            Op::Collect => "collect",
            Op::Dig => "dig",
            Op::Move => "move",
            Op::Give => "give",
            Op::Store => "store",
            Op::Take => "take",
            Op::Use => "use",
            Op::UseOnEntity => "useOnEntity",
            Op::Consume => "consume",
            Op::Surface => "surface",
            Op::Cross => "cross",
            Op::Fight => "fight",
            Op::Flee => "flee",
            Op::Herd => "herd",
            Op::Breed => "breed",
        }
    }
}

impl std::fmt::Display for Op {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

impl Action {
    /** The `op` of the action. */
    pub fn op(&self) -> Op {
        match self {
            Action::Craft { .. } => Op::Craft,
            Action::Mine { .. } => Op::Mine,
            Action::Smelt { .. } => Op::Smelt,
            Action::Hunt { .. } => Op::Hunt,
            Action::Explore { .. } => Op::Explore,
            Action::Prospect { .. } => Op::Prospect,
            Action::Place { .. } => Op::Place,
            Action::Dig { .. } => Op::Dig,
            Action::Put { .. } => Op::Put,
            Action::Collect { .. } => Op::Collect,
            Action::Move { .. } => Op::Move,
            Action::Give { .. } => Op::Give,
            Action::Store { .. } => Op::Store,
            Action::Take { .. } => Op::Take,
            Action::Use { .. } => Op::Use,
            Action::UseOnEntity { .. } => Op::UseOnEntity,
            Action::Consume { .. } => Op::Consume,
            Action::Surface => Op::Surface,
            Action::Cross { .. } => Op::Cross,
            Action::Fight { .. } => Op::Fight,
            Action::Flee { .. } => Op::Flee,
            Action::Herd { .. } => Op::Herd,
            Action::Breed { .. } => Op::Breed,
        }
    }
}

// ---- what is known of the game ---------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recipe {
    pub item: String,
    pub count: i64,
    pub ingredients: IndexMap<String, i64>,
    pub table: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Drop {
    pub block: String,
    pub item: String,
    /** Tools able to harvest the block, weakest first. Empty = bare hand. */
    pub tools: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mob {
    pub health: i64,
    pub drops: IndexMap<String, i64>,
}

/** The blocks an item is used on, or any block. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UsedOn {
    Any,
    Blocks(Vec<String>),
}

impl UsedOn {
    /** The blocks named, `None` for any. */
    pub fn blocks(&self) -> Option<&[String]> {
        match self {
            UsedOn::Any => None,
            UsedOn::Blocks(blocks) => Some(blocks),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChangedCell {
    Itself,
    Above,
}

/** The cell that changes (the block itself, or the one above it) and what it may turn into. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub cell: ChangedCell,
    pub into: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LastsNear {
    pub block: String,
    pub within: i64,
}

/** What using an item on a block does (brick 4). */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockUse {
    /** Any of these items does it. */
    pub tools: Vec<String>,
    /** The blocks it is used on, or any block. */
    pub on: UsedOn,
    /** The cell that changes and what it may turn into; `None` when no block changes. */
    pub change: Option<Change>,
    pub takes: IndexMap<String, i64>,
    pub gives: IndexMap<String, i64>,
    /** A kind of block that appears around as a result (obsidian, from water on lava). */
    pub reveals: Option<String>,
    /**
     * The liquid poured is left running over what it changes (water over lava): poured from a niche
     * dug beside it, it goes on turning the lava it reaches, under each block mined out included,
     * so that nothing mined falls into lava.
     */
    pub left_to_run: bool,
    /** Only works with nothing solid on top: earth is tilled in the open, not under a block of grass. */
    pub open: bool,
    /**
     * What it makes only lasts with this block close by, on its level (tilled earth dries back to
     * dirt away from water). When the goal puts such a block within reach, that block comes first.
     */
    pub lasts_near: Option<LastsNear>,
}

/** What using an item on a creature gives (brick 7). */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EntityUse {
    pub tools: Vec<String>,
    pub on: String,
    /** Used up each time: a bucket becomes a bucket of milk. */
    pub takes: IndexMap<String, i64>,
    pub gives: IndexMap<String, i64>,
    /** A villager's offer instead of a tool: what is taken is paid for what is given, at the villager's own price (these figures are the usual ones, the villager has the last word). */
    pub trade: bool,
}

/** Below that light level, unless they stand on one of those grounds. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shade {
    pub below: i64,
    pub unless: Vec<String>,
}

/** With what a block is sown back, and how many of it one takes. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SownBack {
    pub seed: String,
    pub count: i64,
}

#[derive(Debug, Clone)]
pub struct Knowledge {
    pub recipes: Vec<Recipe>,
    pub drops: Vec<Drop>,
    /** Animals worth hunting. */
    pub mobs: IndexMap<String, Mob>,
    /** Damage per hit; a bare hand does 1. */
    pub weapons: IndexMap<String, i64>,
    /** Output -> the items that smelt into it. */
    pub smelting: IndexMap<String, Vec<String>>,
    pub uses: Vec<BlockUse>,
    pub entity_uses: Vec<EntityUse>,
    /** Blocks put down with an item of another name (wheat, with seeds). */
    pub placed_with: IndexMap<String, String>,
    /** Blocks that only hold on certain ground (wheat, on farmland). */
    pub grows_on: IndexMap<String, Vec<String>>,
    /** Blocks that only hold out of the light (a mushroom): below that light level, unless they stand on one of those grounds. */
    pub dim: IndexMap<String, Shade>,
    /** Blocks that hang on the side of another instead of standing on ground (cocoa, on a jungle log). */
    pub hangs_on: IndexMap<String, Vec<String>>,
    /** Blocks that hang under another and grow downwards (glow berries, under stone). */
    pub hangs_under: IndexMap<String, Vec<String>>,
    /** Blocks that are sown back once taken (the logs of a tree): with what, and how many of it one takes. */
    pub sown_back: IndexMap<String, SownBack>,
    /** Of those, the ones that also need water right beside that ground (sugar cane). */
    pub wet_beside: Vec<String>,
    /** Food -> how much of the hunger bar one item fills. */
    pub foods: IndexMap<String, i64>,
    /** Fuel -> how many items one unit smelts. */
    pub fuels: IndexMap<String, f64>,
    /** Blocks that are dug for rather than walked to, with the height at which they are most common. */
    pub underground: IndexMap<String, i64>,
    /** Blocks one can walk through once placed (a torch). */
    pub passable: IndexSet<String>,
    /** Animals that are kept: what they follow and are bred with, the first being the one to fetch. */
    pub livestock: IndexMap<String, Vec<String>>,
    /**
     * What the TypeScript keeps beside a knowledge in `WeakMap`s keyed by it (the index, the answers
     * worked out once). A copy starts with none of it, as a new object does there: change the tables
     * of a copy before it is used, never after.
     */
    pub(crate) memo: Memo,
}

/** What is worked out of a knowledge once, the first time it is asked. */
#[derive(Debug, Default)]
pub(crate) struct Memo {
    pub(crate) index: OnceCell<Index>,
    pub(crate) rock_made: RefCell<IndexMap<String, bool>>,
    pub(crate) made_by_use: OnceCell<IndexSet<String>>,
    pub(crate) relevant: RefCell<IndexMap<String, Rc<Relevant>>>,
}

impl Clone for Memo {
    fn clone(&self) -> Self {
        Memo::default()
    }
}

// ---- reading a state -------------------------------------------------------------

pub const AIR: &str = "air";

pub fn key(p: Pos) -> String {
    format!("{},{},{}", p.x, p.y, p.z)
}

pub fn dist(a: Pos, b: Pos) -> f64 {
    js::hypot(&[(a.x - b.x) as f64, (a.y - b.y) as f64, (a.z - b.z) as f64])
}

pub fn cell_at(s: &State, p: Pos) -> &str {
    s.cells.get(&key(p)).map_or(AIR, String::as_str)
}

pub fn count(s: &State, item: &str) -> i64 {
    s.inventory.get(item).copied().unwrap_or(0)
}

pub fn held<S: AsRef<str>>(s: &State, items: &[S]) -> i64 {
    items.iter().map(|item| count(s, item.as_ref())).sum()
}

pub fn all(of: Vec<Condition>) -> Condition {
    Condition::All(of)
}

pub fn has<S: AsRef<str>>(items: &[S], n: i64) -> Atom {
    Atom::Has { items: items.iter().map(|item| item.as_ref().to_string()).collect(), count: n }
}

pub fn herd_key(mob: &str, at: Pos) -> String {
    format!("{mob}@{}", key(at))
}

pub fn herd_count(s: &State, mob: &str, at: Pos, of: Option<Age>) -> i64 {
    let herd = s.herds.get(&herd_key(mob, at)).copied().unwrap_or_default();
    match of {
        Some(Age::Grown) => herd.adults,
        Some(Age::Young) => herd.young,
        None => herd.adults + herd.young,
    }
}

pub fn neighbours(p: Pos) -> [Pos; 6] {
    [
        Pos { y: p.y - 1, ..p },
        Pos { x: p.x + 1, ..p },
        Pos { x: p.x - 1, ..p },
        Pos { z: p.z + 1, ..p },
        Pos { z: p.z - 1, ..p },
        Pos { y: p.y + 1, ..p },
    ]
}

pub fn threats_within(s: &State, within: f64) -> Vec<&Threat> {
    let mut near: Vec<&Threat> = s.threats.iter().filter(|threat| dist(threat.at, s.at) <= within).collect();
    near.sort_by(|a, b| dist(a.at, s.at).total_cmp(&dist(b.at, s.at)));
    near
}

pub fn holds(c: &Condition, s: &State, know: &Knowledge) -> bool {
    match c {
        Condition::All(of) => of.iter().all(|sub| holds(sub, s, know)),
        Condition::Atom(atom) => holds_atom(atom, s, know),
    }
}

/** `holds` for a condition known to be an atom. */
pub fn holds_atom(c: &Atom, s: &State, know: &Knowledge) -> bool {
    match c {
        Atom::Has { items, count } => held(s, items) >= *count,
        Atom::Block { at, blocks } => {
            let there = cell_at(s, *at);
            blocks.iter().any(|block| block == there)
        }
        Atom::Station { block } => s.stations.contains(block),
        Atom::Support { cell } => neighbours(*cell).iter().any(|p| {
            let block = cell_at(s, *p);
            block != AIR && !know.passable.contains(block)
        }),
        Atom::Off { cell } => s.at != *cell && (Pos { y: s.at.y + 1, ..s.at }) != *cell,
        Atom::Sees { what } => what.iter().any(|kind| s.visible.contains_key(kind) || s.assumed.contains(kind)),
        Atom::Near { to, within } => match to {
            Target::Itself => true,
            Target::Pos(pos) => dist(s.at, *pos) <= *within,
            Target::Player(player) => s.players.get(player).is_some_and(|sight| sight.distance <= *within),
        },
        Atom::Clear { within } => threats_within(s, *within).is_empty(),
        Atom::Dim { at } => s.bright.get(&key(*at)).copied() != Some(true),
        Atom::Lit { min } => s.light >= *min || count(s, "torch") == 0,
        Atom::Fed { min } => s.food >= hunger_target(*min, s),
        Atom::Breath { min } => s.air >= *min,
        Atom::In { dimension } => s.dimension == *dimension,
        Atom::Safe { health, within } => s.health >= *health || threats_within(s, *within).is_empty(),
        Atom::Delivered { key, count, .. } => s.ledger.get(key).copied().unwrap_or(0) >= *count,
        Atom::Explored { key, hops } => s.ledger.get(key).copied().unwrap_or(0) >= *hops,
        Atom::Creatures { mob, at, count, of, .. } => herd_count(s, mob, *at, *of) >= *count,
    }
}

/** Health only comes back on a nearly full stomach. */
const HEALING_FOOD: i64 = 18;
const HURT_BELOW: i64 = 16;

/** How full the hunger bar should be: `min` when all is well, enough to heal when hurt. */
pub fn hunger_target(min: i64, s: &State) -> i64 {
    if s.health < HURT_BELOW {
        min.max(HEALING_FOOD)
    } else {
        min
    }
}

pub fn atoms(c: &Condition) -> Vec<&Atom> {
    match c {
        Condition::All(of) => of.iter().flat_map(atoms).collect(),
        Condition::Atom(atom) => vec![atom],
    }
}

/** How many of its atoms a condition still misses: the measure of what is left to do. */
pub fn unmet(c: &Condition, s: &State, know: &Knowledge) -> usize {
    atoms(c).into_iter().filter(|atom| !holds_atom(atom, s, know)).count()
}
