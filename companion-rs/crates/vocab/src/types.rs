// Shared vocabulary of the companion loop. Nothing here depends on mineflayer.
use std::fmt;
use std::rc::Rc;

use async_trait::async_trait;
use indexmap::IndexMap;
use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::room::{Facing, RoomSpec, Site};
use crate::shapes::{Frame, PlannedCell, Shape};
use crate::site::{Footprint, TerrainMode};

pub type ItemName = String;
pub type BlockName = String;
pub type MobName = String;

/** Item counts, absent key = 0. */
pub type Inventory = IndexMap<ItemName, i64>;

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    pub result: ItemName,
    pub result_count: i64,
    /** Ingredient counts for one craft. */
    pub ingredients: IndexMap<ItemName, i64>,
    /** True when the recipe does not fit in the 2x2 inventory grid. */
    pub needs_table: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockSource {
    pub block: BlockName,
    /** Tools able to harvest the block, cheapest first. Empty = bare hand. */
    pub tools: Vec<ItemName>,
    /** Minimum number of items dropped per block. */
    pub r#yield: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobSource {
    pub mob: MobName,
    /** Minimum number of items dropped per kill. */
    pub r#yield: i64,
}

/**
 * Static knowledge about the game version: recipes, drops, tools.
 *
 * The lists are borrowed from the implementation: the game data is worked out once and never
 * changes afterwards, and the planner asks for recipes far too often to be handed a copy each
 * time. An item the data does not know gives an empty slice.
 */
pub trait GameData {
    fn has_item(&self, name: &str) -> bool;
    fn item_names(&self) -> &[ItemName];
    fn stack_size(&self, item: &str) -> i64;
    /** True when the item can be placed as a block. */
    fn is_block(&self, item: &str) -> bool;
    /** True for a block one can walk through once placed (torch, flower…). */
    fn is_walk_through(&self, block: &str) -> bool;
    fn recipes(&self, item: &str) -> &[Recipe];
    fn block_sources(&self, item: &str) -> &[BlockSource];
    /** Farm animals that drop the item when killed. */
    fn mob_sources(&self, item: &str) -> &[MobSource];
    /** Alternatives that smelt into the item, empty when it is not smeltable. */
    fn smelt_inputs(&self, item: &str) -> &[ItemName];
}

/**
 * The two optional methods of the TypeScript interface (`scan?`, `distance?`) have default
 * implementations here that behave as their absence did there.
 */
pub trait BlockLookup {
    /** Look for all these kinds at once, before asking about them one by one: one sweep of the area instead of one each. */
    fn scan(&self, _blocks: &[BlockName]) {}
    fn has(&self, block: &str) -> bool;
    /**
     * How far the nearest one is, a level of height counting for three blocks. `None` when unknown:
     * the lookup does not tell distances at all (the default), or not for this kind.
     *
     * `None` never means "not there": that is what `has` says, and a caller asks it first. The one
     * caller (`perceive`) reads the distance only of a kind `has` answered true for, and takes an
     * unknown distance for 0: `lookup.distance(block).unwrap_or(0.0)`.
     */
    fn distance(&self, _block: &str) -> Option<f64> {
        None
    }
}

/** What the planner needs to know about the surroundings. */
#[derive(Clone)]
pub struct Surroundings {
    /** Block types within walking distance, worth going to. */
    pub nearby_blocks: Rc<dyn BlockLookup>,
    /** Crafting table / furnace close enough for the crafting and smelting skills to use. */
    pub stations: Rc<dyn BlockLookup>,
    /** Adult farm animals within hunting distance, by mob name. */
    pub nearby_mobs: Rc<dyn BlockLookup>,
}

impl fmt::Debug for Surroundings {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Surroundings").finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepKind {
    Mine,
    Hunt,
    Craft,
    Smelt,
}

impl StepKind {
    pub fn as_str(self) -> &'static str {
        match self {
            StepKind::Mine => "mine",
            StepKind::Hunt => "hunt",
            StepKind::Craft => "craft",
            StepKind::Smelt => "smelt",
        }
    }
}

/** What the bot is busy with while it obtains something, for the chat lines. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepInfo {
    pub kind: StepKind,
    pub item: ItemName,
    pub count: i64,
}

// ---- tasks, stance and reports ------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default, Serialize, Deserialize)]
pub struct Position {
    pub x: i64,
    pub y: i64,
    pub z: i64,
}

impl Position {
    pub const fn new(x: i64, y: i64, z: i64) -> Self {
        Position { x, y, z }
    }
}

/** Where a tree stood, and the sapling that goes back there: one cell, or the square of a tree that only grows from four; no cell for a tree that cannot be sown back. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stump {
    pub feet: Vec<Position>,
    pub sapling: BlockName,
}

/**
 * What a task is part of: the pattern it was expanded from and the words of the player it
 * answers. Carried by the task, so it is saved with the queue and survives a restart. It is there
 * for what is said, to the model and to the player: the engine never reads it.
 */
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Purpose {
    /** The pattern that was called, and what this task is in it when that says more: a structure, a pattern called inside. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pattern: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    /** What the player said, cut short, and who said it. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asked: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    /** Which task of that request this one is, and of how many. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nth: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub of: Option<i64>,
}

/**
 * A task as the executor runs it: names resolved, quantities and player filled in.
 *
 * In TypeScript `Task = Work & { purpose? }`. Here the work is a field, flattened when written:
 * the JSON is the same object, `{ "type": "obtain", ..., "purpose": {...} }`. Code that cares what
 * a task is matches on `task.work`; `purpose` is reachable whatever the variant.
 */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Task {
    #[serde(flatten)]
    pub work: Work,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub purpose: Option<Purpose>,
}

impl Task {
    pub fn new(work: Work) -> Self {
        Task { work, purpose: None }
    }

    /** The same task, part of something else. */
    pub fn with_purpose(mut self, purpose: Option<Purpose>) -> Self {
        self.purpose = purpose;
        self
    }

    /** The same purpose, other work: what `{ ...task, felled: 2 }` is in TypeScript. */
    pub fn with_work(&self, work: Work) -> Self {
        Task { work, purpose: self.purpose.clone() }
    }

    /** The `type` of the task, as it is written. */
    pub fn kind(&self) -> &'static str {
        self.work.kind()
    }
}

impl From<Work> for Task {
    fn from(work: Work) -> Self {
        Task::new(work)
    }
}

/** `'all' | string[]`: everything carried, or these items. Written as the string "all" or as a list. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ItemSelection {
    All,
    Items(Vec<ItemName>),
}

impl ItemSelection {
    pub fn is_all(&self) -> bool {
        matches!(self, ItemSelection::All)
    }

    /** The items named, `None` for "all". */
    pub fn items(&self) -> Option<&[ItemName]> {
        match self {
            ItemSelection::All => None,
            ItemSelection::Items(items) => Some(items),
        }
    }
}

impl From<Vec<ItemName>> for ItemSelection {
    fn from(items: Vec<ItemName>) -> Self {
        ItemSelection::Items(items)
    }
}

impl Serialize for ItemSelection {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            ItemSelection::All => serializer.serialize_str("all"),
            ItemSelection::Items(items) => items.serialize(serializer),
        }
    }
}

impl<'de> Deserialize<'de> for ItemSelection {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Written {
            Word(String),
            List(Vec<ItemName>),
        }
        match Written::deserialize(deserializer)? {
            Written::Word(word) if word == "all" => Ok(ItemSelection::All),
            Written::Word(word) => Err(D::Error::custom(format!("expected \"all\" or a list of items, found \"{word}\""))),
            Written::List(items) => Ok(ItemSelection::Items(items)),
        }
    }
}

/**
 * `trees`: that many whole trees are felled, whatever logs they give, and each is sown back
 * before the next. `felled` counts those begun, `stumps` are the ones not sown back yet: both
 * are kept with the task, so that a restart neither forgets a tree nor fells one too many.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObtainTask {
    pub items: Vec<ItemName>,
    pub count: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trees: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub felled: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stumps: Option<Vec<Stump>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GiveTask {
    pub items: ItemSelection,
    pub count: Option<i64>,
    pub player: String,
}

/**
 * `into`: null for the chests around or the nearest one remembered; "ender" for an ender chest the bot knows; "player"
 * for the chest at the side of the player; or a place, for the chest nearest to it. With it, only that chest is used.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreTask {
    pub items: ItemSelection,
    pub count: Option<i64>,
    pub into: Option<String>,
    pub player: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComeTask {
    pub player: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GotoTask {
    pub place: String,
}

/** Go to another world (the nether, the overworld) through a portal. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TravelTask {
    pub dimension: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkTask {
    pub place: String,
}

/**
 * Go to a chest, open it, and take `items` out of it (`count` of them, null for all there is), or
 * only look inside when `items` is null. The chest is the nearest to a place, to the player (the
 * one at their side), or to the bot. Asked for by the player in person, so no rule on chests is
 * consulted: it is the player's chest and word.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TakeTask {
    pub items: Option<Vec<ItemName>>,
    pub count: Option<i64>,
    pub place: Option<String>,
    pub player: Option<String>,
}

/**
 * Find where the nearest structure or slime chunk of a kind is, from the world's seed (see seed.ts).
 *
 * `go`: walk there too. `y`: and once in the column, go to this height (what lies underground
 * is entered that way; the seed gives no height, the player does). A height implies `go`.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocateTask {
    pub what: String,
    pub go: bool,
    pub y: Option<i64>,
}

/**
 * A rule on what may be taken out of chests (see chests.ts): an item anywhere, the chests around
 * a place, or both. `player` is whoever said it, for "this chest" (the one at their side).
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReserveTask {
    pub item: Option<ItemName>,
    pub place: Option<String>,
    pub allowed: bool,
    pub player: Option<String>,
}

/** Where the herd is, and how many animals are wanted there in the end. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreedGoal {
    pub at: Position,
    pub count: i64,
}

/** Feed adults of a kind in pairs so that they breed. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreedTask {
    pub mob: MobName,
    pub pairs: i64,
    /** Where the animals to breed are kept, settled when the turn is checked; around the bot when left out. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place: Option<String>,
    /** Set when the task starts and saved: where the herd is, and how many animals are wanted there in the end. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<BreedGoal>,
}

/** Lead animals of a kind to a named place, food in hand, and leave them there. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HerdTask {
    pub mob: MobName,
    pub count: i64,
    pub place: String,
}

/** Go far looking for something that is not found around here. Only ever sent once the player agreed to it. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchTask {
    pub items: Vec<ItemName>,
    pub count: i64,
}

/** Go back to where the bot died, to pick up what it dropped there. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverTask {
    pub at: Position,
}

/**
 * Builds that share a key share a frame: the first one laid out fixes it, and it is
 * written on the others still in the queue, so that they line up with it. With a
 * footprint, the frame is put on the nearest clear, level patch that holds it all;
 * unless `exact`, which puts it right on the spot asked for, whatever stands there.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildSite {
    pub key: String,
    pub frame: Option<Frame>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub footprint: Option<Footprint>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub exact: bool,
}

/**
 * Build a shape. `block` is null only for filling a space with whatever is carried.
 * `cells` is null until the task starts: the shape is then laid out from where the bot
 * stands (after going `where` asked) and saved, so a restart continues the same build.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildTask {
    pub shape: Shape,
    pub block: Option<BlockName>,
    pub r#where: BuildLocation,
    pub direction: Option<Facing>,
    pub cells: Option<Vec<PlannedCell>>,
    /** Spots of the build to remember as places once it is laid out, in frame coordinates [right, up, forward]. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub marks: Option<Vec<BuildMark>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub site: Option<BuildSite>,
    /**
     * Set on the task that makes room for a pattern: its cells are not written in advance
     * but read off the ground when it starts (what is in the way, what is missing underneath).
     */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terrain: Option<TerrainMode>,
}

/**
 * The imperative way out of a pattern: gestures played in order, wrapped in the condition
 * they are there to make true. Skipped when it already holds, checked again once played.
 * A word "@place" in a gesture stands for the three coordinates of that place.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptTask {
    pub label: String,
    pub ensures: ScriptGoal,
    pub bricks: Vec<String>,
}

/** Fill the last room dug back in, with `materials` or with whatever building blocks are carried when null. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FillTask {
    pub materials: Option<Vec<ItemName>>,
}

/**
 * `site` is null until the task starts: the bot first goes `where` asked, then the room
 * is dug from where it stands, towards `direction` (the way it faces when null).
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DigTask {
    pub room: RoomSpec,
    pub r#where: DigLocation,
    pub direction: Option<Facing>,
    pub site: Option<Site>,
}

/** What a task asks for, by `type`. Each kind that carries anything has a struct of its own, so that a function can ask for "a build task". */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Work {
    Obtain(ObtainTask),
    Give(GiveTask),
    Store(StoreTask),
    Come(ComeTask),
    Goto(GotoTask),
    Travel(TravelTask),
    Mark(MarkTask),
    Take(TakeTask),
    Locate(LocateTask),
    Reserve(ReserveTask),
    Explore,
    Breed(BreedTask),
    Herd(HerdTask),
    Search(SearchTask),
    Recover(RecoverTask),
    Build(BuildTask),
    Script(ScriptTask),
    Fill(FillTask),
    Dig(DigTask),
}

impl Work {
    /** The `type` of the task, as it is written. */
    pub fn kind(&self) -> &'static str {
        match self {
            Work::Obtain(_) => "obtain",
            Work::Give(_) => "give",
            Work::Store(_) => "store",
            Work::Come(_) => "come",
            Work::Goto(_) => "goto",
            Work::Travel(_) => "travel",
            Work::Mark(_) => "mark",
            Work::Take(_) => "take",
            Work::Locate(_) => "locate",
            Work::Reserve(_) => "reserve",
            Work::Explore => "explore",
            Work::Breed(_) => "breed",
            Work::Herd(_) => "herd",
            Work::Search(_) => "search",
            Work::Recover(_) => "recover",
            Work::Build(_) => "build",
            Work::Script(_) => "script",
            Work::Fill(_) => "fill",
            Work::Dig(_) => "dig",
        }
    }
}

macro_rules! work_from {
    ($($variant:ident($task:ident)),* $(,)?) => {$(
        impl From<$task> for Work {
            fn from(task: $task) -> Self {
                Work::$variant(task)
            }
        }
        impl From<$task> for Task {
            fn from(task: $task) -> Self {
                Task::new(Work::$variant(task))
            }
        }
    )*};
}

work_from!(
    Obtain(ObtainTask),
    Give(GiveTask),
    Store(StoreTask),
    Come(ComeTask),
    Goto(GotoTask),
    Travel(TravelTask),
    Mark(MarkTask),
    Take(TakeTask),
    Locate(LocateTask),
    Reserve(ReserveTask),
    Breed(BreedTask),
    Herd(HerdTask),
    Search(SearchTask),
    Recover(RecoverTask),
    Build(BuildTask),
    Script(ScriptTask),
    Fill(FillTask),
    Dig(DigTask),
);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildMark {
    pub place: String,
    pub at: [i64; 3],
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ScriptGoal {
    Has { items: Vec<ItemName>, count: i64 },
    Block { place: String, blocks: Vec<BlockName> },
    /** At least `count` creatures of a kind stand within `within` blocks of a place. */
    Creatures { mob: MobName, place: String, within: i64, count: i64 },
}

/** A room the bot dug: what it needs to light it or fill it back later. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomRecord {
    pub room: RoomSpec,
    pub site: Site,
    /** The blocks that were solid before the digging. */
    pub dug: Vec<Position>,
}

pub trait Rooms {
    /** The room dug most recently. */
    fn last(&self) -> Option<RoomRecord>;
    fn save(&self, record: RoomRecord);
}

/** Where to build: like a dig location, or in the frame of the last room dug. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum BuildLocation {
    Here,
    Player { player: String },
    Place { place: String },
    /** Next to the nearest block among these (a tree, a chest…). */
    Block { blocks: Vec<BlockName> },
    Room,
}

impl BuildLocation {
    /** The same location for a dig; `None` for the frame of the last room. */
    pub fn as_dig(&self) -> Option<DigLocation> {
        match self {
            BuildLocation::Here => Some(DigLocation::Here),
            BuildLocation::Player { player } => Some(DigLocation::Player { player: player.clone() }),
            BuildLocation::Place { place } => Some(DigLocation::Place { place: place.clone() }),
            BuildLocation::Block { blocks } => Some(DigLocation::Block { blocks: blocks.clone() }),
            BuildLocation::Room => None,
        }
    }
}

impl From<DigLocation> for BuildLocation {
    fn from(location: DigLocation) -> Self {
        match location {
            DigLocation::Here => BuildLocation::Here,
            DigLocation::Player { player } => BuildLocation::Player { player },
            DigLocation::Place { place } => BuildLocation::Place { place },
            DigLocation::Block { blocks } => BuildLocation::Block { blocks },
        }
    }
}

/** Where a room is to be dug. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum DigLocation {
    Here,
    Player { player: String },
    Place { place: String },
    /** Next to the nearest block among these (a tree, a chest…). */
    Block { blocks: Vec<BlockName> },
}

/** What the bot does when it has no task. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Stance {
    Free,
    Stay,
    Follow { player: String },
    Guard { player: String },
}

/// A union of string literals: an enum whose serde names are the TypeScript strings, with `as_str`.
macro_rules! literals {
    ($(#[$meta:meta])* $name:ident { $($(#[$vmeta:meta])* $variant:ident => $text:literal),* $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, ::serde::Serialize, ::serde::Deserialize)]
        pub enum $name {
            $($(#[$vmeta])* #[serde(rename = $text)] $variant),*
        }

        impl $name {
            pub const ALL: &'static [$name] = &[$($name::$variant),*];

            pub fn as_str(self) -> &'static str {
                match self {
                    $($name::$variant => $text),*
                }
            }

            /** The value a string names, `None` when it names none. */
            pub fn parse(text: &str) -> Option<Self> {
                match text {
                    $($text => Some($name::$variant),)*
                    _ => None,
                }
            }
        }

        impl ::std::fmt::Display for $name {
            fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}
pub(crate) use literals;

literals! {
    FailureCode {
        NoChest => "no_chest",
        ChestFull => "chest_full",
        /** The chest the plan counted on is no longer there. */
        ChestGone => "chest_gone",
        /** A rule says the bot may not take that out of that chest. */
        Reserved => "reserved",
        /** The player asked for something out of a chest that does not hold it. */
        NotInChest => "not_in_chest",
        /** The seed shows none of what was asked for within the distance it is looked for. */
        NoneBySeed => "none_by_seed",
        PlayerNotFound => "player_not_found",
        Unreachable => "unreachable",
        /** Items were tossed towards the player, who did not pick them up. */
        NotReceived => "not_received",
        /** Water or lava next to a block to dig. */
        Hazard => "hazard",
        /** Ran out of blocks to place. */
        MissingBlocks => "missing_blocks",
        /** Going on meant breaking a rule of caution: digging the ground from under one's own feet. */
        Unsafe => "unsafe",
        /** The animals would not breed: they did a few minutes ago, or are too young. Nothing to do for now. */
        Resting => "resting",
    }
}

literals! {
    /** Why a task is blocked: any `FailureCode` (see `From` and `failure_code`), or one of the reasons only a task has. */
    TaskBlockReason {
        /** There is no way to produce the item (trade, other dimension…). */
        Unsupported => "unsupported",
        UnknownItem => "unknown_item",
        NoChest => "no_chest",
        ChestFull => "chest_full",
        ChestGone => "chest_gone",
        Reserved => "reserved",
        NotInChest => "not_in_chest",
        NoneBySeed => "none_by_seed",
        PlayerNotFound => "player_not_found",
        Unreachable => "unreachable",
        NotReceived => "not_received",
        Hazard => "hazard",
        MissingBlocks => "missing_blocks",
        Unsafe => "unsafe",
        Resting => "resting",
        /** Explored around without finding the resource. */
        NotFound => "not_found",
        /** What is wanted is sown and still growing: nothing to do for now, and nothing wrong. */
        NotReady => "not_ready",
        /** What is wanted grows in a field, and there is none around. */
        NotSown => "not_sown",
        /** What is wanted only comes from far away: a long search, which the player has to agree to. */
        Scarce => "scarce",
        /** What is wanted only comes from where the bot cannot go yet. */
        Beyond => "beyond",
        /** Breeding takes two adults, and there are not two around. */
        NoPair => "no_pair",
        /** The same step failed several times in a row. */
        StepFailed => "step_failed",
        NothingToGive => "nothing_to_give",
        /** Lighting or filling was asked before any room was dug. */
        NoRoom => "no_room",
        /** What was to be planted only holds out of the light, and it is too bright there. */
        TooBright => "too_bright",
        /** No enclosed space around to light or fill. */
        NoSpace => "no_space",
        /** The room would come out in the open: the ground slopes away, or there is too little of it above. */
        OpenGround => "open_ground",
        /** Nothing to build on around: open water every way. */
        NoGround => "no_ground",
        /** The build has more blocks than the bot takes on at once. */
        TooBig => "too_big",
        UnknownPlace => "unknown_place",
    }
}

impl From<FailureCode> for TaskBlockReason {
    fn from(code: FailureCode) -> Self {
        match code {
            FailureCode::NoChest => TaskBlockReason::NoChest,
            FailureCode::ChestFull => TaskBlockReason::ChestFull,
            FailureCode::ChestGone => TaskBlockReason::ChestGone,
            FailureCode::Reserved => TaskBlockReason::Reserved,
            FailureCode::NotInChest => TaskBlockReason::NotInChest,
            FailureCode::NoneBySeed => TaskBlockReason::NoneBySeed,
            FailureCode::PlayerNotFound => TaskBlockReason::PlayerNotFound,
            FailureCode::Unreachable => TaskBlockReason::Unreachable,
            FailureCode::NotReceived => TaskBlockReason::NotReceived,
            FailureCode::Hazard => TaskBlockReason::Hazard,
            FailureCode::MissingBlocks => TaskBlockReason::MissingBlocks,
            FailureCode::Unsafe => TaskBlockReason::Unsafe,
            FailureCode::Resting => TaskBlockReason::Resting,
        }
    }
}

impl TaskBlockReason {
    /** The failure of a gesture this reason is, `None` for a reason only a task has. */
    pub fn failure_code(self) -> Option<FailureCode> {
        FailureCode::parse(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "outcome", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum TaskReport {
    Done {
        task: Task,
    },
    Blocked {
        task: Task,
        reason: TaskBlockReason,
        /** Item, place or player the reason is about. */
        subject: String,
        /** Last lines logged by the failing skill, when there are any. */
        detail: String,
    },
}

impl TaskReport {
    pub fn task(&self) -> &Task {
        match self {
            TaskReport::Done { task } | TaskReport::Blocked { task, .. } => task,
        }
    }
}

literals! {
    /** How a far search found where to head for. */
    HeadingSource {
        Seed => "seed",
        Chunks => "chunks",
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ExecutorEvent {
    /** The seed told where the nearest of a kind is: for the player to be told. */
    Located { spot: SeedSpot },
    /** A far search heads for where what it looks for lives, before it looks: `what` is the biome or structure, `source` how it was found. */
    Heading { what: String, x: i64, z: i64, away: i64, way: String, source: HeadingSource },
    /** A chest the player pointed at was opened: what it holds now, for the player to be told. */
    ChestOpened { block: String, items: IndexMap<String, i64> },
    TaskStarted { task: Task },
    StepStarted { step: StepInfo },
    /** The plan changed: its first steps in words, and how many there are in all. */
    Plan { outline: String, steps: i64 },
    Progress { item: ItemName, have: i64 },
    Exploring { search_for: Vec<String> },
    Digging { remaining: i64 },
    Building { remaining: i64 },
    Lighting { remaining: i64 },
    Filling { remaining: i64 },
    /** Monsters the bot cannot take on: it is digging in until they are gone. */
    Sheltering { why: String },
    /** Monsters the bot cannot take on, where digging in is no cover: it is leaving by a portal. */
    Withdrawing { why: String },
    /** `why` is what the engine saw when it cut the gesture short; absent when the stop came from elsewhere (a reflex of Mindcraft, a new order). */
    Interrupted {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        why: Option<String>,
    },
    Resumed,
    /** `dropped` lists the queued tasks abandoned along with a blocked one. */
    TaskFinished { report: TaskReport, dropped: Vec<Task> },
    QueueEmpty,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutorState {
    pub queue: Vec<Task>,
    pub stance: Stance,
}

// ---- ports towards the game ---------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillOutcome {
    /** The gesture was cut short, by a reflex (fight, flight) or by a stop request. */
    pub interrupted: bool,
    pub log: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<FailureCode>,
}

literals! {
    /** What an exploration hop looks out for. */
    ExploreKind {
        Blocks => "blocks",
        Mobs => "mobs",
    }
}

literals! {
    /** Where a piece of armor goes. */
    WearSlot {
        Head => "head",
        Torso => "torso",
        Legs => "legs",
        Feet => "feet",
        OffHand => "off-hand",
    }
}

/** What an item is used on: the block in this cell, or the nearest in sight among these kinds. Written `{ "at": ... }` or `{ "kinds": [...] }`. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UseTarget {
    At(Position),
    Kinds(Vec<BlockName>),
}

/** Around a spot: within that many blocks of it. */
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Near {
    pub at: Position,
    pub within: f64,
}

/** Gestures in the world. Each resolves when the gesture ends, successfully or not. */
#[async_trait(?Send)]
pub trait Skills {
    /** Break blocks among `blocks` until `count` more of `item` are held. `felled` is told of each tree as it is begun: where it stands and what it is sown back with. */
    async fn mine(&self, blocks: &[BlockName], item: &str, count: i64, felled: Option<&dyn Fn(Stump)>) -> SkillOutcome;
    async fn craft(&self, item: &str, times: i64) -> SkillOutcome;
    /** Smelt `count` of `input`, burning `fuel`. */
    async fn smelt(&self, input: &str, count: i64, fuel: &str) -> SkillOutcome;
    /** Kill animals among `mobs` and pick up their drops until `count` more of `item` are held. */
    async fn hunt(&self, mobs: &[MobName], item: &str, count: i64) -> SkillOutcome;
    /** One exploration hop, stopping early when one of the blocks (or animals) comes in sight. */
    async fn explore(&self, search_for: &[String], kind: ExploreKind) -> SkillOutcome;
    /** A stretch of staircase or gallery in search of ore found around `level`, stopping early when one of the blocks is close by. */
    async fn tunnel(&self, search_for: &[BlockName], level: i64) -> SkillOutcome;
    /** Carry out planned cells in order: dig those marked air, place the others. */
    async fn build(&self, cells: &[PlannedCell]) -> SkillOutcome;
    /** Use an item on a block: the one in this cell, or the nearest in sight among these kinds. With `left_to_run`, a liquid poured onto the nearest of the kinds is poured from a niche and left running. */
    async fn use_on_block(&self, tool: &str, target: &UseTarget, left_to_run: bool) -> SkillOutcome;
    /** Use an item on creatures of a kind until `count` more of `item` is held. */
    async fn use_on_entity(&self, tool: &str, kind: &str, item: &str, count: i64) -> SkillOutcome;
    /** Pay villagers `give` for `get`, each at its own offer, until `count` more of `get` is held. */
    async fn trade(&self, kind: &str, give: &str, get: &str, count: i64) -> SkillOutcome;
    /** Feed grown animals two by two, mates close to each other; those on the ground of `near` when given (see groundOf). */
    async fn breed(&self, mob: &str, foods: &[ItemName], pairs: i64, near: Option<Near>) -> SkillOutcome;
    /** Lead up to `count` animals of a kind to a position, one of these foods in hand, then leave and shut the gates behind. */
    async fn herd(&self, mob: &str, foods: &[ItemName], count: i64, to: Position) -> SkillOutcome;
    /** Eat or drink one of an item. */
    async fn consume(&self, item: &str) -> SkillOutcome;
    /** Take back a crafting table or a furnace standing close by. */
    async fn collect(&self, block: &str) -> SkillOutcome;
    /** Get the head out of the water. */
    async fn surface(&self) -> SkillOutcome;
    /** Put a piece of armor on, in its slot ("head", "torso", "legs", "feet"). */
    async fn wear(&self, item: &str, slot: WearSlot) -> SkillOutcome;
    /** Walk into the portal at this position and wait for the other world to load. */
    async fn cross(&self, portal: Position) -> SkillOutcome;
    /**
     * Take cover from what cannot be fought: dig in where the bot stands and close the hole
     * over its head. Fails with `unsafe` when the ground will not do.
     */
    async fn shelter(&self) -> SkillOutcome;
    /** Come out of the shelter: open it and climb back up. */
    async fn unshelter(&self) -> SkillOutcome;
    /** Dig into a wall near by, two blocks deep and two high: cover from what is too tall to follow. Fails with `unsafe` when there is none. */
    async fn niche(&self) -> SkillOutcome;
    /** Come out of it. */
    async fn leave_niche(&self) -> SkillOutcome;
    /** Strike what is hostile within a sword's reach without leaving the hole, until health is down to `stop_below`. */
    async fn strike(&self, stop_below: f64) -> SkillOutcome;
    /** Get behind a block that hides the bot from the shooters of fire in view, and wait there for one to come near. Fails with `unsafe` when there is none. */
    async fn take_cover(&self) -> SkillOutcome;
    /** Drink a potion of fire resistance that is carried. */
    async fn drink_fire_resistance(&self) -> SkillOutcome;
    /** Fight the hostile mobs within this range until none is left. */
    async fn fight(&self, range: f64) -> SkillOutcome;
    /** Get this far away from where the bot stands. */
    async fn flee(&self, distance: f64) -> SkillOutcome;
    async fn give(&self, player: &str, item: &str, count: i64) -> SkillOutcome;
    /** Put the item in the containers around, or in the one at `at` when given (the bot walks there first), and in no other when `only`. */
    async fn store(&self, item: &str, count: i64, at: Option<Position>, only: bool) -> SkillOutcome;
    /**
     * Walk to the container at `at` and take up to `count` of the item out of it; with no item,
     * only look inside. `told`: the player asked for this one in person, no rule is consulted.
     */
    async fn take(&self, item: Option<&str>, count: i64, at: Position, told: bool) -> SkillOutcome;
    async fn go_to_player(&self, player: &str) -> SkillOutcome;
    /** Walk to a position, stopping within this many blocks of it. */
    async fn go_to(&self, position: Position, within: f64) -> SkillOutcome;
    /**
     * Walk towards a spot known only by x and z (what the seed tells of a structure), to within
     * this many blocks of it on the ground, whatever its height. One leg of a long way: the walk
     * may end short of it, where the world stops being loaded, and is asked again from there.
     */
    async fn go_to_column(&self, x: i64, z: i64, within: f64) -> SkillOutcome;
    /** The three stances run until interrupted. */
    async fn follow(&self, player: &str) -> SkillOutcome;
    async fn guard(&self, player: &str) -> SkillOutcome;
    async fn stay(&self) -> SkillOutcome;
    /** One elementary brick called by hand, for trying it out (see bricks/console.ts). */
    async fn brick(&self, words: &[String]) -> SkillOutcome;
    /** Interrupt the gesture in progress and wait for it to end. */
    async fn stop(&self);
    /** False while any gesture runs, including the reflexes this port does not start. */
    fn is_idle(&self) -> bool;
}

/** How many creatures of a kind stand somewhere, grown and young. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Creatures {
    pub adults: i64,
    pub young: i64,
}

literals! {
    /** Whether fire resistance is working, or a potion of it is carried. */
    FireResistance {
        Active => "active",
        Carried => "carried",
        None => "none",
    }
}

/** A hostile mob in view. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Threat {
    pub id: i64,
    pub kind: MobName,
    pub position: Position,
    /** A neutral mob that has struck the bot lately. */
    #[serde(default, skip_serializing_if = "is_false")]
    pub angry: bool,
}

/** A container standing somewhere: what a player means by "that chest". */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerAt {
    pub block: String,
    pub at: Position,
}

pub trait WorldView {
    fn inventory(&self) -> Inventory;
    /** Armor worn and what the other hand holds: owned, but not in the bags. */
    fn worn(&self) -> Inventory;
    /** How lit the spot where the bot stands is, 0 to 15. */
    fn light(&self) -> i64;
    fn surroundings(&self) -> Surroundings;
    fn position(&self) -> Position;
    /** Distance to a player in sight, null when the player is not around. */
    fn distance_to_player(&self, player: &str) -> Option<f64>;
    /** Where a player in sight stands, null when the player is not around. */
    fn player_position(&self, player: &str) -> Option<Position>;
    /** Nearest block among these within scan range, null when there is none. */
    fn nearest_block(&self, blocks: &[BlockName]) -> Option<Position>;
    /** How many creatures of a kind stand within `within` blocks of a position (of the bot when null), grown and young. */
    fn creatures(&self, mob: &str, near: Option<Position>, within: f64) -> Creatures;
    /** How many hostile mobs are within this range, seen or not: what is heard through a wall. */
    fn hostiles(&self, range: f64) -> i64;
    /** Whether fire resistance is working, or a potion of it is carried. */
    fn fire_resistance(&self) -> FireResistance;
    /** Is there a cell near that is hidden from the shooters of fire in view? */
    fn cover_near(&self) -> bool;
    /** Hostile mobs within this range. */
    fn threats(&self, range: f64) -> Vec<Threat>;
    /** Is there a wall near enough to dig into, as cover from what is too tall to follow? */
    fn niche_near(&self) -> bool;
    fn chest_nearby(&self) -> bool;
    /** The containers within `radius` of a position (of the bot when null), nearest first: what a player means by "that chest". */
    fn containers_around(&self, near: Option<Position>, radius: f64) -> Vec<ContainerAt>;
    fn vitals(&self) -> Vitals;
    fn facing(&self) -> Facing;
    /** Name of the block at a position, null when the area is not loaded. */
    fn block_at(&self, position: Position) -> Option<BlockName>;
    /**
     * What the bot perceives as the enclosed space around a position: the connected
     * walk-through blocks that have a roof. Empty in the open, null beyond `limit` blocks.
     */
    fn open_space(&self, from: Position, limit: i64) -> Option<Vec<Position>>;
    /** How many of these blocks are still solid. */
    fn solid_count(&self, cells: &[Position]) -> i64;
    /** How lit a walk-through cell is, 0 to 15, from torches or from the sky. Null when the area is not loaded. */
    fn light_at(&self, position: Position) -> Option<i64>;
    /** The dimension and the biome of a position (of the bot when left out). */
    fn whereabouts(&self, position: Option<Position>) -> Whereabouts;
    /**
     * The nearest spot, in the loaded chunks, whose biome's name holds one of these words; null when none is loaded.
     * The game tells a biome far beyond the distance at which a block is seen: it is what a search heads for.
     */
    fn biome_near(&self, words: &[String]) -> Option<Position>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Vitals {
    /** Both out of 20. */
    pub health: i64,
    pub food: i64,
    /** Breath left, out of 20, once the way up to the air is paid for; below 20 the head is under water. */
    pub air: i64,
    pub night: bool,
}

/** Name of the place set to the inside of the last shelter built. */
pub const INSIDE: &str = "inside";
/** And of a clear spot beside it, far enough for something to be laid out there whichever way the bot faces. */
pub const OUTSIDE: &str = "outside";

/** Which world a position is in, and what the land is like there: what tells two places apart. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Whereabouts {
    /** "overworld", "the_nether", "the_end". */
    pub dimension: String,
    /** "plains", "birch_forest"... Null when the game does not say. */
    pub biome: Option<String>,
}

literals! {
    /** Who made a landmark known: the player naming a spot, a pattern placing a spot of its own, the bot building it. */
    LandmarkSource {
        Player => "player",
        Pattern => "pattern",
        Built => "built",
    }
}

/**
 * Something at a spot that means something to a player: a bed, a chest, a field, a portal, a spot
 * the player named. Landmarks close to one another make a site (see places.ts).
 *
 * It extends `Whereabouts` in TypeScript: `dimension` and `biome` are its own fields here, and
 * `whereabouts()` gives them back as one.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Landmark {
    /** "overworld", "the_nether", "the_end". */
    pub dimension: String,
    /** "plains", "birch_forest"... Null when the game does not say. */
    pub biome: Option<String>,
    /** Stable key: the name for a named spot, "<kind>_<n>" for the others. */
    pub id: String,
    /** A kind of the landmark table (bed, chest, field...), or "mark" for a spot named by someone. */
    pub kind: String,
    pub at: Position,
    /** For a mark: the name it was given. A name given by the player names the site it is in. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /** What it holds when that tells it apart: the crop of a field. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /** Who made it known: the player naming a spot, a pattern placing a spot of its own, the bot building it. */
    pub source: LandmarkSource,
    pub since: String,
}

impl Landmark {
    pub fn whereabouts(&self) -> Whereabouts {
        Whereabouts { dimension: self.dimension.clone(), biome: self.biome.clone() }
    }
}

/** What a container held when the bot last opened it. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerRecord {
    /** "<dimension>:x,y,z". */
    pub id: String,
    /** chest, trapped_chest, barrel or ender_chest. */
    pub block: String,
    pub at: Position,
    pub dimension: String,
    /**
     * What it held then, by item. Every ender chest shows the same: the one inventory the bot has
     * in them all, so that of an ender chest is read from there, not from the record.
     */
    pub items: IndexMap<String, i64>,
    /** When it was last opened; null for one the bot put down and never looked into. */
    pub seen: Option<String>,
}

/** What a gesture tells of a container it just opened. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerSeen {
    pub block: String,
    pub at: Position,
    pub dimension: String,
    pub items: IndexMap<String, i64>,
}

/** A container, by what tells it from every other: its block, its spot and its world. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerRef {
    pub block: String,
    pub at: Position,
    pub dimension: String,
}

/** The zone a rule on containers holds in: around a spot of a world. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessArea {
    pub dimension: String,
    pub at: Position,
    pub radius: i64,
}

/**
 * One rule on what the bot may take out of containers: the item, a zone around a spot, or both.
 * The rules come in the order they were given, and the latest one that fits wins (see chests.ts).
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRule {
    /** Null for any item. */
    pub item: Option<String>,
    /** Null for every container. */
    pub area: Option<AccessArea>,
    pub allowed: bool,
}

/** Where the containers the bot knows, and the rules on them, are kept. */
pub trait Containers {
    /** The containers known in a dimension, with what they held. */
    fn containers(&self, dimension: &str) -> Vec<ContainerRecord>;
    /** A container was opened: this is what it holds now. */
    fn opened(&self, seen: ContainerSeen);
    /** The bot put a container down: it is known, and empty as far as the bot knows. */
    fn placed(&self, block: &str, at: Position, dimension: &str);
    /** A container the bot counted on is no longer there. */
    fn gone(&self, at: Position, dimension: &str);
    /** May the bot take this item out of that container? */
    fn may_take(&self, container: &ContainerRef, item: &str) -> bool;
    fn add_rule(&self, rule: AccessRule);
}

/** A spot the seed tells of: the middle of a chunk, or the position of a structure, on the horizontal plane. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedSpot {
    /** "slime_chunk", "village", "fortress"... */
    pub kind: String,
    pub x: i64,
    pub z: i64,
    /** The dimension it is in, which x and z are the coordinates of. */
    pub dimension: String,
    /** How deep or high it is, when that is part of what the seed tells (a dungeon); otherwise nobody knows. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<i64>,
    /** Set when the spot is an estimate, not what the game will certainly have: why, in one sentence. */
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub estimate: Option<String>,
    /** How far it is from where it was asked from, in blocks of the overworld: a block of the nether is eight. */
    pub away: i64,
}

/** A spot on the horizontal plane. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Column {
    pub x: i64,
    pub z: i64,
}

impl From<Position> for Column {
    fn from(position: Position) -> Self {
        Column { x: position.x, z: position.z }
    }
}

/**
 * What the world's seed tells, asked only when the player gave the seed and turned the option on
 * (see seed.ts). Positions are on the horizontal plane: how high the ground is there is for the
 * bot to find out on arrival.
 */
pub trait Seed {
    /** The kinds of spot it can find. */
    fn kinds(&self) -> Vec<String>;
    /**
     * The nearest of a kind within `radius` blocks of a spot, null when there is none or the kind is
     * not known. `near` is in the dimension `from` (the overworld when left out): a structure of
     * another dimension is looked for around the same place, a nether block being eight of the overworld.
     */
    fn locate(&self, kind: &str, near: Column, radius: f64, from: Option<&str>) -> Option<SeedSpot>;
    /**
     * The nearest biome of a dimension (the overworld's when left out) whose name holds one of these words, within `radius` blocks of a spot; null when there
     * is none, or when the seed tools cannot read biomes. Worked out from the seed, so it needs no loaded chunk. The spot is
     * the first one found of that biome, near enough to head for: biomes are hundreds of blocks wide.
     */
    fn biome(&self, words: &[String], near: Column, radius: f64, dimension: Option<&str>) -> Option<SeedSpot>;
}

/** Where the places the engine names (`mark`, the marks of a pattern) are kept. */
pub trait Places {
    /** A named spot, a landmark by id, or a site by key (see places.ts). */
    fn get(&self, name: &str) -> Option<Position>;
    /** Name a spot. `source` is "player" for a spot the player asked to remember. */
    fn set(&self, name: &str, position: Position, r#where: Option<Whereabouts>, source: Option<LandmarkSource>);
    /** Something meaningful was built here (a bed, a chest, a field...). Optional in TypeScript: places that keep no landmarks do nothing of it. */
    fn note(&self, _kind: &str, _position: Position, _where: &Whereabouts, _detail: Option<&str>) {}
    /**
     * Where the landmarks of a kind are, in a world (the portals known, to go through one). Optional in
     * TypeScript, where every caller takes its absence for "none known": so does the default here.
     */
    fn known(&self, _kind: &str, _dimension: &str) -> Vec<Position> {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::de::DeserializeOwned;
    use serde_json::{json, Value};

    /** Read as the type and written again, the JSON is what it was: nothing lost, nothing added, nothing renamed. */
    fn round_trip<T: DeserializeOwned + Serialize>(written: Value) -> T {
        let read: T = serde_json::from_value(written.clone()).unwrap_or_else(|error| panic!("{written}: {error}"));
        assert_eq!(serde_json::to_value(&read).expect("written"), written);
        read
    }

    #[test]
    fn every_task_is_read_and_written_as_the_typescript_bot_writes_it() {
        let tasks = json!([
            { "type": "obtain", "items": ["oak_log"], "count": 4 },
            { "type": "obtain", "items": ["oak_log"], "count": 0, "trees": 3, "felled": 1, "stumps": [{ "feet": [{ "x": 1, "y": 64, "z": -2 }], "sapling": "oak_sapling" }], "purpose": { "pattern": "fell_and_replant", "asked": "cut three trees", "by": "Steve", "nth": 1, "of": 2 } },
            { "type": "give", "items": "all", "count": null, "player": "Steve" },
            { "type": "give", "items": ["bread", "apple"], "count": 3, "player": "Steve" },
            { "type": "store", "items": "all", "count": null, "into": null, "player": null },
            { "type": "store", "items": ["cobblestone"], "count": 64, "into": "ender", "player": "Steve" },
            { "type": "come", "player": "Steve" },
            { "type": "goto", "place": "home" },
            { "type": "travel", "dimension": "the_nether" },
            { "type": "mark", "place": "home" },
            { "type": "take", "items": null, "count": null, "place": null, "player": "Steve" },
            { "type": "take", "items": ["iron_ingot"], "count": 2, "place": "home", "player": null },
            { "type": "locate", "what": "village", "go": true, "y": null },
            { "type": "locate", "what": "slime_chunk", "go": true, "y": 30 },
            { "type": "reserve", "item": "diamond", "place": null, "allowed": false, "player": "Steve" },
            { "type": "explore" },
            { "type": "explore", "purpose": { "asked": "look around" } },
            { "type": "breed", "mob": "cow", "pairs": 2 },
            { "type": "breed", "mob": "cow", "pairs": 2, "place": "pen", "goal": { "at": { "x": 0, "y": 64, "z": 0 }, "count": 6 } },
            { "type": "herd", "mob": "sheep", "count": 2, "place": "pen" },
            { "type": "search", "items": ["sugar_cane"], "count": 3 },
            { "type": "recover", "at": { "x": 10, "y": 12, "z": -40 } },
            { "type": "build", "shape": { "kind": "single" }, "block": "torch", "where": { "kind": "here" }, "direction": null, "cells": null },
            {
                "type": "build",
                "shape": { "kind": "boxes", "boxes": [{ "block": "oak_fence", "from": [0, 0, 1], "to": [4, 0, 1] }, { "block": "oak_fence_gate", "from": [2, 0, 1], "to": [2, 0, 1], "facing": "back" }] },
                "block": "oak_fence",
                "where": { "kind": "place", "place": "home" },
                "direction": "east",
                "cells": [{ "x": 1, "y": 64, "z": 2, "block": "oak_fence_gate", "facing": "west" }, { "x": 1, "y": 63, "z": 3, "block": "dirt", "accept": ["dirt", "grass_block"] }, { "x": 1, "y": 64, "z": 3, "block": "cocoa", "with": "cocoa_beans", "against": { "x": 1, "y": 64, "z": 4 } }],
                "marks": [{ "place": "pen", "at": [2, 0, 3] }],
                "site": { "key": "pen#1", "frame": { "origin": { "x": 1, "y": 64, "z": 2 }, "facing": "east" }, "footprint": { "min": [0, 0, 1], "max": [4, 1, 5] }, "exact": true },
                "purpose": { "pattern": "pen", "part": "fence" }
            },
            { "type": "build", "shape": { "kind": "floor", "width": 5, "length": 5, "dry": true }, "block": "wheat", "where": { "kind": "block", "blocks": ["water"] }, "direction": null, "cells": null, "site": { "key": "field", "frame": null }, "terrain": "level" },
            { "type": "build", "shape": { "kind": "space", "mode": "light" }, "block": null, "where": { "kind": "room" }, "direction": null, "cells": null },
            { "type": "build", "shape": { "kind": "box", "width": 5, "length": 5, "height": 4, "hollow": true }, "block": "cobblestone", "where": { "kind": "player", "player": "Steve" }, "direction": null, "cells": null },
            { "type": "script", "label": "light the portal", "ensures": { "kind": "block", "place": "portal", "blocks": ["nether_portal"] }, "bricks": ["goto @portal", "use flint_and_steel @portal"] },
            { "type": "script", "label": "", "ensures": { "kind": "has", "items": ["bucket"], "count": 1 }, "bricks": [] },
            { "type": "script", "label": "", "ensures": { "kind": "creatures", "mob": "chicken", "place": "pen", "within": 4, "count": 2 }, "bricks": [] },
            { "type": "fill", "materials": null },
            { "type": "fill", "materials": ["dirt"] },
            { "type": "dig", "room": { "width": 5, "length": 7, "height": 3, "depth": 6 }, "where": { "kind": "here" }, "direction": null, "site": null },
            { "type": "dig", "room": { "width": 5, "length": 7, "height": 3, "depth": 6 }, "where": { "kind": "block", "blocks": ["oak_log"] }, "direction": "north", "site": { "origin": { "x": 0, "y": 64, "z": 0 }, "facing": "north" } }
        ]);
        let read: Vec<Task> = round_trip(tasks);
        assert_eq!(read[0].kind(), "obtain");
        assert_eq!(read[1].purpose.as_ref().and_then(|purpose| purpose.nth), Some(1));
        assert!(matches!(&read[2].work, Work::Give(GiveTask { items: ItemSelection::All, count: None, .. })));
        assert!(matches!(read[15].work, Work::Explore));
        // Every kind of work is in the list above.
        let kinds: indexmap::IndexSet<&str> = read.iter().map(Task::kind).collect();
        assert_eq!(kinds.len(), 19);
    }

    #[test]
    fn items_are_all_or_a_list_and_nothing_else() {
        assert!(serde_json::from_value::<ItemSelection>(json!("everything")).is_err());
        assert_eq!(serde_json::from_value::<ItemSelection>(json!(["dirt"])).ok(), Some(ItemSelection::Items(vec!["dirt".to_string()])));
    }

    #[test]
    fn the_state_the_events_and_the_reports_keep_their_shape() {
        round_trip::<ExecutorState>(json!({ "queue": [{ "type": "come", "player": "Steve" }], "stance": { "kind": "follow", "player": "Steve" } }));
        for stance in [json!({ "kind": "free" }), json!({ "kind": "stay" }), json!({ "kind": "guard", "player": "Steve" })] {
            round_trip::<Stance>(stance);
        }
        let task = json!({ "type": "obtain", "items": ["oak_log"], "count": 4, "purpose": { "asked": "wood" } });
        let blocked = json!({ "outcome": "blocked", "task": task, "reason": "not_found", "subject": "oak_log", "detail": "" });
        let report: TaskReport = round_trip(blocked.clone());
        assert_eq!(report.task().kind(), "obtain");
        round_trip::<TaskReport>(json!({ "outcome": "done", "task": task }));
        let events = json!([
            { "type": "located", "spot": { "kind": "village", "x": 100, "z": -200, "dimension": "overworld", "away": 224 } },
            { "type": "located", "spot": { "kind": "dungeon", "x": 1, "z": 2, "dimension": "overworld", "y": 30, "estimate": "the game may not have it", "away": 3 } },
            { "type": "heading", "what": "jungle", "x": 1, "z": 2, "away": 900, "way": "north-east", "source": "seed" },
            { "type": "chest_opened", "block": "chest", "items": { "dirt": 3, "apple": 1 } },
            { "type": "task_started", "task": task },
            { "type": "step_started", "step": { "kind": "smelt", "item": "iron_ingot", "count": 3 } },
            { "type": "plan", "outline": "mine, craft", "steps": 2 },
            { "type": "progress", "item": "oak_log", "have": 2 },
            { "type": "exploring", "searchFor": ["oak_log"] },
            { "type": "digging", "remaining": 3 },
            { "type": "building", "remaining": 3 },
            { "type": "lighting", "remaining": 3 },
            { "type": "filling", "remaining": 3 },
            { "type": "sheltering", "why": "three zombies" },
            { "type": "withdrawing", "why": "a ghast" },
            { "type": "interrupted" },
            { "type": "interrupted", "why": "hungry" },
            { "type": "resumed" },
            { "type": "task_finished", "report": blocked, "dropped": [task] },
            { "type": "queue_empty" }
        ]);
        round_trip::<Vec<ExecutorEvent>>(events);
    }

    #[test]
    fn the_words_are_those_of_typescript() {
        for code in FailureCode::ALL {
            assert_eq!(json!(code), json!(code.as_str()));
            // A failure of a gesture is a reason for a task to be blocked, under the same word.
            assert_eq!(TaskBlockReason::from(*code).as_str(), code.as_str());
            assert_eq!(TaskBlockReason::from(*code).failure_code(), Some(*code));
        }
        assert_eq!(FailureCode::ALL.len(), 13);
        assert_eq!(TaskBlockReason::ALL.len(), 30);
        assert_eq!(TaskBlockReason::NotFound.failure_code(), None);
        assert_eq!(json!(WearSlot::OffHand), json!("off-hand"));
        assert_eq!(json!(FireResistance::None), json!("none"));
        assert_eq!(json!(UseTarget::At(Position::new(1, 2, 3))), json!({ "at": { "x": 1, "y": 2, "z": 3 } }));
        assert_eq!(json!(UseTarget::Kinds(vec!["dirt".to_string()])), json!({ "kinds": ["dirt"] }));
        round_trip::<SkillOutcome>(json!({ "interrupted": false, "log": "done" }));
        round_trip::<SkillOutcome>(json!({ "interrupted": true, "log": "", "code": "chest_full" }));
        round_trip::<Threat>(json!({ "id": 7, "kind": "zombie", "position": { "x": 1, "y": 2, "z": 3 } }));
        round_trip::<Threat>(json!({ "id": 7, "kind": "enderman", "position": { "x": 1, "y": 2, "z": 3 }, "angry": true }));
    }

    #[test]
    fn what_is_remembered_keeps_its_shape() {
        round_trip::<Landmark>(json!({ "id": "home", "kind": "mark", "at": { "x": 1, "y": 2, "z": 3 }, "name": "home", "source": "player", "since": "2026-01-01T00:00:00.000Z", "dimension": "overworld", "biome": "plains" }));
        round_trip::<Landmark>(json!({ "id": "field_1", "kind": "field", "at": { "x": 1, "y": 2, "z": 3 }, "detail": "wheat", "source": "built", "since": "2026-01-01T00:00:00.000Z", "dimension": "overworld", "biome": null }));
        round_trip::<ContainerRecord>(json!({ "id": "overworld:1,2,3", "block": "chest", "at": { "x": 1, "y": 2, "z": 3 }, "dimension": "overworld", "items": { "dirt": 3 }, "seen": null }));
        round_trip::<AccessRule>(json!({ "item": null, "area": { "dimension": "overworld", "at": { "x": 1, "y": 2, "z": 3 }, "radius": 6 }, "allowed": false }));
        round_trip::<AccessRule>(json!({ "item": "diamond", "area": null, "allowed": true }));
        round_trip::<RoomRecord>(json!({ "room": { "width": 5, "length": 7, "height": 3, "depth": 6 }, "site": { "origin": { "x": 0, "y": 64, "z": 0 }, "facing": "west" }, "dug": [{ "x": 1, "y": 2, "z": 3 }] }));
        round_trip::<Recipe>(json!({ "result": "stick", "resultCount": 4, "ingredients": { "oak_planks": 2 }, "needsTable": false }));
        round_trip::<BlockSource>(json!({ "block": "stone", "tools": ["wooden_pickaxe"], "yield": 1 }));
        round_trip::<MobSource>(json!({ "mob": "cow", "yield": 1 }));
    }
}
