// Test double for the game: no Minecraft server, just the state the companion observes.
//
// The game is shared between a test and the engine (`Rc<FakeGame>`, as `Rc<dyn Skills>` and as
// `Rc<dyn WorldView>`): what the TypeScript changes through its one reference is behind `Cell`
// and `RefCell` here, and every field a test pokes at is public.
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::time::{SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use futures::channel::oneshot;
use futures::future::LocalBoxFuture;
use indexmap::{IndexMap, IndexSet};
use vocab::chests::{items_of, may_take, with_opened, with_placed};
use vocab::crops::crop_kind;
use vocab::game_data::DumpedGameData;
use vocab::js;
use vocab::room::Facing;
use vocab::scarce::in_biome;
use vocab::shapes::PlannedCell;
use vocab::{
    AccessRule, BlockLookup, BlockName, ContainerAt, ContainerRecord, ContainerRef, ContainerSeen, Containers, Creatures, ExploreKind, FailureCode, FireResistance, GameData, Inventory, ItemName, MobName, Near, Position, SkillOutcome, Skills, Stump,
    Surroundings, Threat, UseTarget, Vitals, WearSlot, Whereabouts, WorldView,
};

use crate::knowledge::knowledge_of;

/** The game data of 1.21.1: `export const data = createGameData('1.21.1')`. */
pub fn data() -> &'static DumpedGameData {
    vocab::game_data::fixture()
}

fn ok() -> SkillOutcome {
    SkillOutcome { interrupted: false, log: String::new(), code: None }
}

fn cell_key(at: Position) -> String {
    format!("{},{},{}", at.x, at.y, at.z)
}

/** `key.split(',').map(Number)`, 0 for what is missing. */
fn cell_of(key: &str) -> Position {
    let mut parts = key.split(',').map(|part| part.parse().unwrap_or(0));
    Position { x: parts.next().unwrap_or(0), y: parts.next().unwrap_or(0), z: parts.next().unwrap_or(0) }
}

/** `new Date().toISOString()`. */
fn iso_now() -> String {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    let (days, seconds, millis) = ((since.as_secs() / 86_400) as i64, since.as_secs() % 86_400, since.subsec_millis());
    // The civil date of a count of days since 1970 (Howard Hinnant's `civil_from_days`).
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z", seconds / 3_600, seconds % 3_600 / 60, seconds % 60)
}

/**
 * What the gestures tell of the containers they open, and ask before they take something out
 * (`ContainerHooks` of `compositions/guard_store.ts`, which stays in TypeScript).
 */
pub trait ContainerHooks {
    /** A container was opened: this is what it holds now. */
    fn seen(&self, seen: ContainerSeen);
    /** The container the plan counted on is gone. */
    fn gone(&self, at: Position, dimension: &str);
    /** May this item be taken out of that container (see chests.rs)? */
    fn may(&self, container: &ContainerRef, item: &str) -> bool;
}

/** What the bot knows of its containers, kept in memory only: the same rules as the real ones (chests.rs). */
pub struct FakeContainers {
    pub records: RefCell<Vec<ContainerRecord>>,
    pub ender: RefCell<IndexMap<String, i64>>,
    pub rules: RefCell<Vec<AccessRule>>,
    /** The blocks the bot put down itself, "x,y,z": what a closed setting still lets it take from. */
    pub own: RefCell<IndexSet<String>>,
    /** What time it is when a container is opened: the clock of the machine, unless a test sets another. */
    pub now: RefCell<Rc<dyn Fn() -> String>>,
    open: bool,
}

impl FakeContainers {
    pub fn new(open: bool) -> Self {
        FakeContainers { records: RefCell::new(Vec::new()), ender: RefCell::new(IndexMap::new()), rules: RefCell::new(Vec::new()), own: RefCell::new(IndexSet::new()), now: RefCell::new(Rc::new(iso_now)), open }
    }
}

impl Default for FakeContainers {
    fn default() -> Self {
        FakeContainers::new(true)
    }
}

impl Containers for FakeContainers {
    fn containers(&self, dimension: &str) -> Vec<ContainerRecord> {
        let ender = self.ender.borrow();
        self.records.borrow().iter().filter(|record| record.dimension == dimension).map(|record| ContainerRecord { items: items_of(record, &ender).clone(), ..record.clone() }).collect()
    }
    fn opened(&self, seen: ContainerSeen) {
        if seen.block == "ender_chest" {
            *self.ender.borrow_mut() = seen.items.clone();
        }
        let now = self.now.borrow().clone();
        let records = with_opened(&self.records.borrow(), &seen, &now());
        *self.records.borrow_mut() = records;
    }
    fn placed(&self, block: &str, at: Position, dimension: &str) {
        let records = with_placed(&self.records.borrow(), block, at, dimension);
        *self.records.borrow_mut() = records;
    }
    fn gone(&self, at: Position, dimension: &str) {
        self.records.borrow_mut().retain(|record| !(record.dimension == dimension && record.at == at));
    }
    fn may_take(&self, container: &ContainerRef, item: &str) -> bool {
        may_take(&self.rules.borrow(), self.open, &self.own.borrow(), container, item)
    }
    fn add_rule(&self, rule: AccessRule) {
        self.rules.borrow_mut().push(rule);
    }
}

/** The hooks a test of the chests gives the game: what a gesture finds goes to the containers, and they say what may be taken. */
impl ContainerHooks for FakeContainers {
    fn seen(&self, seen: ContainerSeen) {
        self.opened(seen);
    }
    fn gone(&self, at: Position, dimension: &str) {
        Containers::gone(self, at, dimension);
    }
    fn may(&self, container: &ContainerRef, item: &str) -> bool {
        self.may_take(container, item)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct FakePlayer {
    pub name: String,
    pub distance: f64,
}

/** A container away from the bot: the block, and what it holds. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Vault {
    pub block: String,
    pub items: Inventory,
}

/** Animals of a kind: how many grown, how many young, and how many grown ones stand at the spot they were led to. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct FakeHerd {
    pub adults: i64,
    pub young: i64,
    pub led: i64,
}

/** A set of kinds in sight, as a lookup: what a `Set` is to the TypeScript's `BlockLookup`. */
struct Seen(IndexSet<String>);

impl BlockLookup for Seen {
    fn has(&self, block: &str) -> bool {
        self.0.contains(block)
    }
}

/** What a test runs after each brick line of a script: given the game and the line. */
pub type OnBrick = Rc<dyn Fn(&FakeGame, &[String])>;

/** What a test waits on before a gesture starts: given the name of the gesture, as it is written in `calls`. */
pub type Gate = Rc<dyn Fn(&str) -> LocalBoxFuture<'static, ()>>;

/** A world reduced to what the executor can observe: an inventory, blocks in sight, a player, a chest. */
pub struct FakeGame {
    pub inv: RefCell<Inventory>,
    pub visible: RefCell<IndexSet<BlockName>>,
    /** Blocks that come in sight after that many exploration hops. */
    pub hidden: RefCell<IndexMap<BlockName, i64>>,
    pub hops: Cell<i64>,
    /** Animals in sight, and those that come in sight after that many exploration hops. */
    pub mobs: RefCell<IndexSet<String>>,
    pub hidden_mobs: RefCell<IndexMap<String, i64>>,
    pub player: RefCell<Option<FakePlayer>>,
    pub chest: RefCell<Option<Inventory>>,
    /** Containers away from the bot, by "x,y,z": the block, and what they hold. */
    pub vaults: RefCell<IndexMap<String, Vault>>,
    /** Where the gestures tell what they find in the containers they open (the memory, in the real game). */
    pub hooks: RefCell<Option<Rc<dyn ContainerHooks>>>,
    pub given: RefCell<Inventory>,
    pub here: Cell<Position>,
    pub calls: RefCell<Vec<String>>,
    /** Gestures listed here are interrupted once, as a fight would do. */
    pub interrupt_once: RefCell<IndexSet<String>>,
    /** Gestures listed here do nothing. */
    pub broken: RefCell<IndexSet<String>>,
    /** When false, tossed items are left on the ground: the player does not pick them up. */
    pub player_catches: Cell<bool>,
    /** When set, the bot stands on the ground in the open: everything from this height up is air. */
    pub ground_level: Cell<Option<i64>>,
    /** Blocks already dug out; everything else is solid rock. */
    pub dug: RefCell<IndexSet<String>>,
    /** How many blocks one dig gesture clears (`i64::MAX` for no limit), and whether lava is in the way. */
    pub dig_per_gesture: Cell<i64>,
    pub lava_ahead: Cell<bool>,
    pub way: Cell<Facing>,
    /** Where the player stands, and where the nearest block asked for is. */
    pub player_at: Cell<Position>,
    pub nearest_block_at: Cell<Position>,
    release_stance: RefCell<Option<oneshot::Sender<()>>>,
    /** Where the tree a log is taken from stands, for whoever asks to be told of trees felled. */
    pub stump: Cell<Position>,
    pub logs_per_tree: Cell<i64>,
    /** Blocks placed by build gestures, by position; and the enclosed space the bot would perceive. */
    pub placed: RefCell<IndexMap<String, String>>,
    pub perceived: RefCell<Option<Vec<Position>>>,
    /** How far one leg of a walk to a column takes the bot: a world that is loaded no further than that. */
    pub column_leg: Cell<f64>,
    /** Armor put on: out of the bags, still owned. */
    pub wearing: RefCell<Inventory>,
    pub brightness: Cell<i64>,
    /**
     * Animals by kind: how many grown, how many young, and how many grown ones stand at the spot
     * they were led to. The others are around the bot, wherever it is.
     */
    pub herds: RefCell<IndexMap<String, FakeHerd>>,
    /** When true the animals do not take food: they bred a moment ago. */
    pub resting: Cell<bool>,
    pub led_to: Cell<Option<Position>>,
    pub health: Cell<i64>,
    pub air: Cell<i64>,
    pub hunger: Cell<i64>,
    /** A villager pays one emerald for `price` of the item (a farmer's wheat). */
    pub villager_price: RefCell<IndexMap<String, i64>>,
    /** The world on the other side of the portal, and the one a portal leads to. */
    pub crosses_to: RefCell<IndexMap<String, String>>,
    /** Hostile mobs around; fighting or fleeing gets rid of them. */
    pub monsters: RefCell<Vec<Threat>>,
    pub night: Cell<bool>,
    /** True once the bot has dug in. When `no_shelter` is set, digging in is not possible here. */
    pub sheltered: Cell<bool>,
    pub no_shelter: Cell<bool>,
    /** How many times the bot is asked about monsters while dug in before they wander off. */
    pub monsters_leave_after: Cell<i64>,
    /** How many times it was asked so far. */
    pub heard: Cell<i64>,
    /** Is there a wall to dig into near by? */
    pub wall: Cell<bool>,
    /** Fire resistance, and a place hidden from the fire. */
    pub fire: Cell<FireResistance>,
    pub covered: Cell<bool>,
    /** Light everywhere before any torch: 0 underground. */
    pub ambient: Cell<i64>,
    /** The whole fake world is one biome, set by a test that tells places apart by it. */
    pub dimension: RefCell<String>,
    pub biome: RefCell<Option<String>>,
    /** Where the loaded chunks hold a biome, by name, set by a test of a search that heads for one. */
    pub biomes: RefCell<Vec<(String, Position)>>,
    /**
     * A gesture waits here before it starts, when a test sets it: what the TypeScript tests do by
     * replacing a method of the game with one that awaits first (`game.explore = async () => ...`).
     */
    pub gate: RefCell<Option<Gate>>,
    /** The bricks played by hand, their words joined: what a test's subclass of the game keeps in TypeScript. */
    pub played: RefCell<Vec<String>>,
    /** What a brick does in the game of a test (a subclass overriding `brick` in TypeScript): called with the words, before the gesture is counted. */
    pub on_brick: RefCell<Option<OnBrick>>,
}

impl Default for FakeGame {
    fn default() -> Self {
        FakeGame::new()
    }
}

impl FakeGame {
    pub fn new() -> Self {
        FakeGame {
            inv: RefCell::new(IndexMap::new()),
            visible: RefCell::new(IndexSet::new()),
            hidden: RefCell::new(IndexMap::new()),
            hops: Cell::new(0),
            mobs: RefCell::new(IndexSet::new()),
            hidden_mobs: RefCell::new(IndexMap::new()),
            player: RefCell::new(Some(FakePlayer { name: "louis".to_string(), distance: 30.0 })),
            chest: RefCell::new(None),
            vaults: RefCell::new(IndexMap::new()),
            hooks: RefCell::new(None),
            given: RefCell::new(IndexMap::new()),
            here: Cell::new(Position { x: 0, y: 64, z: 0 }),
            calls: RefCell::new(Vec::new()),
            interrupt_once: RefCell::new(IndexSet::new()),
            broken: RefCell::new(IndexSet::new()),
            player_catches: Cell::new(true),
            ground_level: Cell::new(None),
            dug: RefCell::new(IndexSet::new()),
            dig_per_gesture: Cell::new(i64::MAX),
            lava_ahead: Cell::new(false),
            way: Cell::new(Facing::North),
            player_at: Cell::new(Position { x: 30, y: 64, z: 30 }),
            nearest_block_at: Cell::new(Position { x: -20, y: 66, z: 12 }),
            release_stance: RefCell::new(None),
            stump: Cell::new(Position { x: 3, y: 64, z: 3 }),
            logs_per_tree: Cell::new(5),
            placed: RefCell::new(IndexMap::new()),
            perceived: RefCell::new(Some(Vec::new())),
            column_leg: Cell::new(f64::INFINITY),
            wearing: RefCell::new(IndexMap::new()),
            brightness: Cell::new(15),
            herds: RefCell::new(IndexMap::new()),
            resting: Cell::new(false),
            led_to: Cell::new(None),
            health: Cell::new(20),
            air: Cell::new(20),
            hunger: Cell::new(20),
            villager_price: RefCell::new([("wheat".to_string(), 20)].into_iter().collect()),
            crosses_to: RefCell::new([("overworld".to_string(), "the_nether".to_string()), ("the_nether".to_string(), "overworld".to_string())].into_iter().collect()),
            monsters: RefCell::new(Vec::new()),
            night: Cell::new(false),
            sheltered: Cell::new(false),
            no_shelter: Cell::new(false),
            monsters_leave_after: Cell::new(2),
            heard: Cell::new(0),
            wall: Cell::new(true),
            fire: Cell::new(FireResistance::None),
            covered: Cell::new(false),
            ambient: Cell::new(0),
            dimension: RefCell::new("overworld".to_string()),
            biome: RefCell::new(Some("plains".to_string())),
            biomes: RefCell::new(Vec::new()),
            gate: RefCell::new(None),
            played: RefCell::new(Vec::new()),
            on_brick: RefCell::new(None),
        }
    }

    /** `game.inv = { ... }`: the bags hold this and nothing else. */
    pub fn set_inv(&self, items: &[(&str, i64)]) {
        *self.inv.borrow_mut() = items.iter().map(|(item, count)| (item.to_string(), *count)).collect();
    }

    /** `game.inv[item] ?? 0`. */
    pub fn count(&self, item: &str) -> i64 {
        self.inv.borrow().get(item).copied().unwrap_or(0)
    }

    /** `game.visible.add(block)`. */
    pub fn see(&self, block: &str) {
        self.visible.borrow_mut().insert(block.to_string());
    }

    fn is_open(&self, position: Position) -> bool {
        let here = self.here.get();
        // The bot never stands walled in on all sides: there is room for a crafting table to its south.
        let beside = position.x == here.x && position.z == here.z + 1 && (position.y == here.y || position.y == here.y + 1);
        beside || self.dug.borrow().contains(&cell_key(position)) || self.ground_level.get().is_some_and(|level| position.y >= level)
    }

    async fn pass_gate(&self, name: &str) {
        let gate = self.gate.borrow().clone();
        if let Some(gate) = gate {
            gate(name).await;
        }
    }

    async fn attempt(&self, name: &str, effect: impl FnOnce()) -> SkillOutcome {
        self.pass_gate(name).await;
        self.calls.borrow_mut().push(name.to_string());
        if self.interrupt_once.borrow_mut().shift_remove(name) {
            return SkillOutcome { interrupted: true, log: String::new(), code: None };
        }
        if !self.broken.borrow().contains(name) {
            effect();
        }
        ok()
    }

    fn add(&self, item: &str, count: i64) {
        let mut inv = self.inv.borrow_mut();
        let total = inv.get(item).copied().unwrap_or(0) + count;
        if total == 0 {
            inv.shift_remove(item);
        } else {
            inv.insert(item.to_string(), total);
        }
    }

    fn reveal(&self) {
        self.hops.set(self.hops.get() + 1);
        let mut visible = self.visible.borrow_mut();
        for (block, after) in self.hidden.borrow().iter() {
            if self.hops.get() >= *after {
                visible.insert(block.clone());
            }
        }
    }

    async fn hold(&self, name: &str) -> SkillOutcome {
        self.calls.borrow_mut().push(name.to_string());
        let (release, released) = oneshot::channel();
        *self.release_stance.borrow_mut() = Some(release);
        if released.await.is_err() {
            // Another stance took its place: this one is never released, as in TypeScript.
            futures::future::pending::<()>().await;
        }
        SkillOutcome { interrupted: true, log: String::new(), code: None }
    }

    fn hooks(&self) -> Option<Rc<dyn ContainerHooks>> {
        self.hooks.borrow().clone()
    }

    fn clear_monsters(&self) {
        self.monsters.borrow_mut().clear();
    }
}

#[async_trait(?Send)]
impl Skills for FakeGame {
    async fn mine(&self, blocks: &[BlockName], asked: &str, count: i64, felled: Option<&dyn Fn(Stump)>) -> SkillOutcome {
        let mut count = count;
        let sapling = match asked.strip_suffix("_log") {
            Some(wood) => format!("{wood}_sapling"),
            None => asked.to_string(),
        };
        if let Some(felled) = felled.filter(|_| sapling != asked) {
            felled(Stump { feet: vec![self.stump.get()], sapling });
            // A whole tree comes down, whatever was asked for.
            count = count.max(self.logs_per_tree.get());
        }
        let block = blocks.iter().find(|block| self.visible.borrow().contains(*block)).cloned();
        // A ripe crop gives what it gives; what the engine knows the block to give, by luck too (a
        // sapling from leaves), is given when asked for; anything else is looked up in the game data.
        let known = block.as_ref().is_some_and(|block| knowledge_of(data()).drops.iter().any(|drop| drop.block == *block && drop.item == asked));
        let drop: Option<String> = crop_kind(block.as_deref().unwrap_or("")).map(|(crop, _)| crop.gives.clone()).or_else(|| {
            if known {
                Some(asked.to_string())
            } else {
                block.as_ref().and_then(|block| data().item_names().iter().find(|item| data().block_sources(item).iter().any(|source| source.block == *block)).cloned())
            }
        });
        self.attempt(&format!("mine {}", drop.as_deref().unwrap_or("undefined")), || {
            if let Some(drop) = &drop {
                self.add(drop, count);
            }
        })
        .await
    }

    async fn hunt(&self, mobs: &[MobName], item: &str, count: i64) -> SkillOutcome {
        self.attempt(&format!("hunt {item}"), || {
            if mobs.iter().any(|mob| self.mobs.borrow().contains(mob)) {
                self.add(item, count);
            }
        })
        .await
    }

    async fn craft(&self, item: &str, times: i64) -> SkillOutcome {
        self.attempt(&format!("craft {item}"), || {
            let recipe = data().recipes(item).iter().find(|recipe| recipe.ingredients.iter().all(|(name, n)| self.count(name) >= n * times));
            let Some(recipe) = recipe else { return };
            if recipe.needs_table && !self.visible.borrow().contains("crafting_table") {
                return;
            }
            for (name, n) in &recipe.ingredients {
                self.add(name, -n * times);
            }
            self.add(item, recipe.result_count * times);
        })
        .await
    }

    async fn smelt(&self, input: &str, count: i64, fuel: &str) -> SkillOutcome {
        let output = data().item_names().iter().find(|item| data().smelt_inputs(item).iter().any(|smelted| smelted == input));
        self.attempt(&format!("smelt {input}"), || {
            // The furnace burns the fuel it was told to, and needs enough of it.
            let burnt = (count as f64 / if fuel == "coal" || fuel == "charcoal" { 8.0 } else { 1.5 }).ceil() as i64;
            let Some(output) = output else { return };
            if !self.visible.borrow().contains("furnace") || self.count(input) < count || self.count(fuel) < burnt {
                return;
            }
            self.add(fuel, -burnt);
            self.add(input, -count);
            self.add(output, count);
        })
        .await
    }

    async fn collect(&self, block: &str) -> SkillOutcome {
        self.attempt(&format!("collect {block}"), || {
            let found = self.placed.borrow().iter().find(|(_, placed)| *placed == block).map(|(key, _)| key.clone());
            if let Some(key) = found {
                self.placed.borrow_mut().shift_remove(&key);
                self.visible.borrow_mut().shift_remove(block);
                self.add(block, 1);
            }
        })
        .await
    }

    async fn tunnel(&self, _search_for: &[BlockName], _level: i64) -> SkillOutcome {
        self.attempt("tunnel", || self.reveal()).await
    }

    async fn explore(&self, _search_for: &[String], _kind: ExploreKind) -> SkillOutcome {
        self.attempt("explore", || {
            self.reveal();
            let mut mobs = self.mobs.borrow_mut();
            for (mob, after) in self.hidden_mobs.borrow().iter() {
                if self.hops.get() >= *after {
                    mobs.insert(mob.clone());
                }
            }
        })
        .await
    }

    async fn build(&self, cells: &[PlannedCell]) -> SkillOutcome {
        if self.lava_ahead.get() && cells.iter().any(|cell| cell.block == "air") {
            self.calls.borrow_mut().push("build".to_string());
            return SkillOutcome { interrupted: false, log: "lava".to_string(), code: Some(FailureCode::Hazard) };
        }
        self.attempt("build", || {
            let mut left = self.dig_per_gesture.get();
            for cell in cells {
                let key = cell_key(cell.at());
                if cell.block == "air" {
                    if !self.inv.borrow().keys().any(|item| item.ends_with("_pickaxe")) {
                        return;
                    }
                    if self.dug.borrow().contains(&key) && !self.placed.borrow().contains_key(&key) {
                        continue;
                    }
                    if left <= 0 {
                        return;
                    }
                    left -= 1;
                    self.dug.borrow_mut().insert(key.clone());
                    self.placed.borrow_mut().shift_remove(&key);
                } else {
                    // Put down with an item of another name when the plan says so (seeds for wheat).
                    let item = cell.with.as_deref().unwrap_or(&cell.block);
                    if self.count(item) == 0 {
                        return;
                    }
                    self.add(item, -1);
                    self.placed.borrow_mut().insert(key.clone(), cell.block.clone());
                    if cell.block == "torch" {
                        self.brightness.set(14);
                    }
                    if cell.block == "crafting_table" || cell.block == "furnace" {
                        self.visible.borrow_mut().insert(cell.block.clone());
                    }
                    if !data().is_walk_through(&cell.block) {
                        self.dug.borrow_mut().shift_remove(&key);
                    }
                }
            }
        })
        .await
    }

    async fn give(&self, _player: &str, item: &str, count: i64) -> SkillOutcome {
        if !self.player_catches.get() {
            self.calls.borrow_mut().push(format!("give {item}"));
            self.add(item, -count);
            return SkillOutcome { interrupted: false, log: "never received".to_string(), code: Some(FailureCode::NotReceived) };
        }
        self.attempt(&format!("give {item}"), || {
            self.add(item, -count);
            *self.given.borrow_mut().entry(item.to_string()).or_insert(0) += count;
        })
        .await
    }

    async fn store(&self, item: &str, count: i64, at: Option<Position>, only: bool) -> SkillOutcome {
        self.attempt(&format!("store {item}"), || {
            if let Some(at) = at {
                let stored = self.vaults.borrow_mut().get_mut(&cell_key(at)).map(|vault| {
                    *vault.items.entry(item.to_string()).or_insert(0) += count;
                    vault.clone()
                });
                if let Some(vault) = stored {
                    self.here.set(at);
                    self.add(item, -count);
                    if let Some(hooks) = self.hooks() {
                        hooks.seen(ContainerSeen { block: vault.block, at, dimension: "overworld".to_string(), items: vault.items });
                    }
                    return;
                }
            }
            if only {
                return;
            }
            let mut chest = self.chest.borrow_mut();
            let Some(chest) = chest.as_mut() else { return };
            self.add(item, -count);
            *chest.entry(item.to_string()).or_insert(0) += count;
        })
        .await
    }

    async fn take(&self, item: Option<&str>, count: i64, at: Position, told: bool) -> SkillOutcome {
        self.attempt(&format!("take {}", item.unwrap_or("a look")), || {
            let hooks = self.hooks();
            let Some(vault) = self.vaults.borrow().get(&cell_key(at)).cloned() else {
                if let Some(hooks) = hooks {
                    hooks.gone(at, "overworld");
                }
                return;
            };
            if let (Some(item), false, Some(hooks)) = (item, told, &hooks) {
                if !hooks.may(&ContainerRef { block: vault.block.clone(), at, dimension: "overworld".to_string() }, item) {
                    return;
                }
            }
            self.here.set(at);
            let mut items = vault.items;
            if let Some(item) = item {
                let taken = count.min(items.get(item).copied().unwrap_or(0));
                self.add(item, taken);
                if taken > 0 {
                    *items.entry(item.to_string()).or_insert(0) -= taken;
                    if let Some(vault) = self.vaults.borrow_mut().get_mut(&cell_key(at)) {
                        vault.items = items.clone();
                    }
                }
            }
            if let Some(hooks) = hooks {
                hooks.seen(ContainerSeen { block: vault.block, at, dimension: "overworld".to_string(), items });
            }
        })
        .await
    }

    async fn go_to_column(&self, x: i64, z: i64, within: f64) -> SkillOutcome {
        self.attempt("goToColumn", || {
            let here = self.here.get();
            let (dx, dz) = ((x - here.x) as f64, (z - here.z) as f64);
            let left = js::hypot(&[dx, dz]);
            if left <= within {
                return;
            }
            let step = (left - within).min(self.column_leg.get());
            // The TypeScript leaves the bot between two blocks; a position is whole here, so it is rounded to the nearest.
            self.here.set(Position { x: js::round(here.x as f64 + (dx / left) * step) as i64, y: here.y, z: js::round(here.z as f64 + (dz / left) * step) as i64 });
        })
        .await
    }

    async fn go_to_player(&self, _player: &str) -> SkillOutcome {
        self.attempt("goToPlayer", || {
            if let Some(player) = self.player.borrow_mut().as_mut() {
                player.distance = 2.0;
            }
        })
        .await
    }

    async fn go_to(&self, position: Position, _within: f64) -> SkillOutcome {
        self.attempt("goTo", || self.here.set(position)).await
    }

    async fn follow(&self, _player: &str) -> SkillOutcome {
        self.hold("follow").await
    }
    async fn guard(&self, _player: &str) -> SkillOutcome {
        self.hold("guard").await
    }
    async fn stay(&self) -> SkillOutcome {
        self.hold("stay").await
    }

    async fn brick(&self, words: &[String]) -> SkillOutcome {
        self.played.borrow_mut().push(words.join(" "));
        let on_brick = self.on_brick.borrow().clone();
        if let Some(on_brick) = on_brick {
            on_brick(self, words);
        }
        self.attempt("brick", || {}).await
    }

    async fn stop(&self) {
        let release = self.release_stance.borrow_mut().take();
        if let Some(release) = release {
            let _ = release.send(());
        }
    }

    fn is_idle(&self) -> bool {
        true
    }

    async fn breed(&self, mob: &str, foods: &[ItemName], pairs: i64, _near: Option<Near>) -> SkillOutcome {
        let outcome = self.attempt(&format!("breed {mob}"), || {}).await;
        let herd = self.herds.borrow().get(mob).copied();
        let food = foods.iter().find(|candidate| self.count(candidate) >= 2);
        let (Some(herd), Some(food), false) = (herd, food, outcome.interrupted) else { return outcome };
        if self.resting.get() {
            return SkillOutcome { code: Some(FailureCode::Resting), ..outcome };
        }
        let made = pairs.min(herd.adults.div_euclid(2)).min(self.count(food).div_euclid(2));
        self.add(food, -2 * made);
        if let Some(herd) = self.herds.borrow_mut().get_mut(mob) {
            herd.young += made;
        }
        outcome
    }

    async fn herd(&self, mob: &str, foods: &[ItemName], count: i64, to: Position) -> SkillOutcome {
        self.attempt(&format!("herd {mob}"), || {
            if !foods.iter().any(|food| self.count(food) > 0) {
                return;
            }
            let mut herds = self.herds.borrow_mut();
            let Some(herd) = herds.get_mut(mob) else { return };
            herd.led = count.min(herd.adults);
            self.led_to.set(Some(to));
        })
        .await
    }

    /** Brick 4 as the fake world knows it: a hoe tills, a bucket fills or empties, flint and steel lights. */
    async fn use_on_block(&self, tool: &str, target: &UseTarget, _left_to_run: bool) -> SkillOutcome {
        self.attempt(&format!("use {tool}"), || {
            if self.count(tool) == 0 {
                return;
            }
            let at = match target {
                UseTarget::Kinds(kinds) => {
                    if !kinds.iter().any(|kind| self.visible.borrow().contains(kind)) {
                        return;
                    }
                    if tool == "bucket" {
                        self.add("bucket", -1);
                        self.add("water_bucket", 1);
                    } else if tool == "water_bucket" {
                        self.add("water_bucket", -1);
                        self.add("bucket", 1);
                        self.see("obsidian");
                    }
                    return;
                }
                UseTarget::At(at) => *at,
            };
            let above = cell_key(Position { y: at.y + 1, ..at });
            if tool.ends_with("_hoe") {
                self.placed.borrow_mut().insert(cell_key(at), "farmland".to_string());
            } else if tool == "flint_and_steel" {
                self.placed.borrow_mut().insert(above, "nether_portal".to_string());
            } else if tool == "water_bucket" {
                self.add("water_bucket", -1);
                self.add("bucket", 1);
                self.placed.borrow_mut().insert(above, "water".to_string());
            }
        })
        .await
    }

    async fn use_on_entity(&self, tool: &str, kind: &str, item: &str, count: i64) -> SkillOutcome {
        self.attempt(&format!("use {tool} on {kind}"), || {
            if self.count(tool) == 0 || !self.mobs.borrow().contains(kind) {
                return;
            }
            // A bucket is filled, shears are kept.
            if tool == "bucket" {
                self.add(tool, -count);
            }
            self.add(item, count);
        })
        .await
    }

    async fn trade(&self, kind: &str, give: &str, get: &str, count: i64) -> SkillOutcome {
        self.attempt(&format!("trade {give} for {get} with {kind}"), || {
            let price = self.villager_price.borrow().get(give).copied().unwrap_or(0);
            if !self.mobs.borrow().contains(kind) || price == 0 || get != "emerald" {
                return;
            }
            let times = count.min(self.count(give).div_euclid(price));
            self.add(give, -times * price);
            self.add(get, times);
        })
        .await
    }

    async fn consume(&self, item: &str) -> SkillOutcome {
        self.attempt(&format!("eat {item}"), || {
            if self.count(item) == 0 {
                return;
            }
            self.add(item, -1);
            self.hunger.set((self.hunger.get() + 8).min(20));
        })
        .await
    }

    async fn surface(&self) -> SkillOutcome {
        self.attempt("surface", || self.air.set(20)).await
    }

    async fn wear(&self, item: &str, _slot: WearSlot) -> SkillOutcome {
        self.attempt(&format!("wear {item}"), || {
            if self.count(item) == 0 {
                return;
            }
            self.add(item, -1);
            self.wearing.borrow_mut().insert(item.to_string(), 1);
        })
        .await
    }

    async fn cross(&self, _portal: Position) -> SkillOutcome {
        self.attempt("cross", || {
            let other = self.crosses_to.borrow().get(self.dimension.borrow().as_str()).cloned();
            if let Some(other) = other {
                *self.dimension.borrow_mut() = other;
            }
        })
        .await
    }

    async fn shelter(&self) -> SkillOutcome {
        let outcome = self.attempt("shelter", || {}).await;
        if outcome.interrupted || self.broken.borrow().contains("shelter") {
            return outcome;
        }
        if self.no_shelter.get() {
            return SkillOutcome { code: Some(FailureCode::Unsafe), ..outcome };
        }
        self.sheltered.set(true);
        outcome
    }

    async fn unshelter(&self) -> SkillOutcome {
        self.attempt("unshelter", || self.sheltered.set(false)).await
    }

    async fn niche(&self) -> SkillOutcome {
        let outcome = self.attempt("niche", || {}).await;
        if outcome.interrupted || self.broken.borrow().contains("niche") {
            return outcome;
        }
        self.sheltered.set(true);
        outcome
    }

    async fn leave_niche(&self) -> SkillOutcome {
        self.attempt("leaveNiche", || self.sheltered.set(false)).await
    }

    async fn strike(&self, _stop_below: f64) -> SkillOutcome {
        self.attempt("strike", || self.clear_monsters()).await
    }

    async fn take_cover(&self) -> SkillOutcome {
        let outcome = self.attempt("cover", || {}).await;
        if outcome.interrupted || self.broken.borrow().contains("cover") || self.covered.get() {
            return outcome;
        }
        SkillOutcome { code: Some(FailureCode::Unsafe), ..outcome }
    }

    async fn drink_fire_resistance(&self) -> SkillOutcome {
        self.attempt("drink", || self.fire.set(FireResistance::Active)).await
    }

    async fn fight(&self, _range: f64) -> SkillOutcome {
        self.attempt("fight", || self.clear_monsters()).await
    }

    async fn flee(&self, _distance: f64) -> SkillOutcome {
        self.attempt("flee", || self.clear_monsters()).await
    }
}

impl WorldView for FakeGame {
    fn inventory(&self) -> Inventory {
        self.inv.borrow().clone()
    }
    fn worn(&self) -> Inventory {
        self.wearing.borrow().clone()
    }
    fn light(&self) -> i64 {
        self.brightness.get()
    }
    fn creatures(&self, mob: &str, near: Option<Position>, _within: f64) -> Creatures {
        let herd = self.herds.borrow().get(mob).copied().unwrap_or_default();
        let Some(near) = near else { return Creatures { adults: herd.adults, young: herd.young } };
        let led_to = self.led_to.get();
        // Led somewhere: the grown ones led there, and the young once bred there.
        if Some(near) == led_to {
            return Creatures { adults: herd.led, young: if Some(self.here.get()) == led_to { herd.young } else { 0 } };
        }
        if near == self.here.get() {
            return Creatures { adults: herd.adults, young: herd.young };
        }
        Creatures { adults: 0, young: 0 }
    }
    fn surroundings(&self) -> Surroundings {
        // Animals of a herd are in sight, as they would be around the bot.
        let mut nearby_mobs = self.mobs.borrow().clone();
        nearby_mobs.extend(self.herds.borrow().iter().filter(|(_, herd)| herd.adults + herd.young > 0).map(|(mob, _)| mob.clone()));
        let visible: Rc<dyn BlockLookup> = Rc::new(Seen(self.visible.borrow().clone()));
        Surroundings { nearby_blocks: visible.clone(), stations: visible, nearby_mobs: Rc::new(Seen(nearby_mobs)) }
    }
    fn position(&self) -> Position {
        self.here.get()
    }
    fn distance_to_player(&self, player: &str) -> Option<f64> {
        self.player.borrow().as_ref().filter(|known| known.name == player).map(|known| known.distance)
    }
    fn facing(&self) -> Facing {
        self.way.get()
    }
    fn player_position(&self, player: &str) -> Option<Position> {
        self.player.borrow().as_ref().filter(|known| known.name == player).map(|_| self.player_at.get())
    }
    fn threats(&self, _range: f64) -> Vec<Threat> {
        // Dug in, the bot sees nothing; it still hears them.
        if self.sheltered.get() {
            Vec::new()
        } else {
            self.monsters.borrow().clone()
        }
    }
    fn hostiles(&self, _range: f64) -> i64 {
        // They lose interest in someone they cannot see.
        if self.sheltered.get() {
            self.heard.set(self.heard.get() + 1);
            if self.heard.get() > self.monsters_leave_after.get() {
                self.clear_monsters();
            }
        }
        self.monsters.borrow().len() as i64
    }
    fn niche_near(&self) -> bool {
        self.wall.get()
    }
    fn fire_resistance(&self) -> FireResistance {
        self.fire.get()
    }
    fn cover_near(&self) -> bool {
        self.covered.get()
    }
    fn nearest_block(&self, blocks: &[BlockName]) -> Option<Position> {
        blocks.iter().any(|block| self.visible.borrow().contains(block)).then(|| self.nearest_block_at.get())
    }
    fn block_at(&self, position: Position) -> Option<BlockName> {
        if let Some(placed) = self.placed.borrow().get(&cell_key(position)).filter(|placed| !placed.is_empty()) {
            return Some(placed.clone());
        }
        Some(if self.is_open(position) { "air" } else { "stone" }.to_string())
    }
    fn open_space(&self, _from: Position, _limit: i64) -> Option<Vec<Position>> {
        self.perceived.borrow().clone()
    }
    fn solid_count(&self, cells: &[Position]) -> i64 {
        cells
            .iter()
            .filter(|cell| match self.placed.borrow().get(&cell_key(**cell)).filter(|placed| !placed.is_empty()) {
                Some(placed) => !data().is_walk_through(placed),
                None => !self.is_open(**cell),
            })
            .count() as i64
    }
    fn containers_around(&self, near: Option<Position>, radius: f64) -> Vec<ContainerAt> {
        let from = near.unwrap_or(self.here.get());
        let mut found: Vec<(ContainerAt, f64)> = self
            .vaults
            .borrow()
            .iter()
            .map(|(key, vault)| {
                let at = cell_of(key);
                (ContainerAt { block: vault.block.clone(), at }, js::hypot(&[(at.x - from.x) as f64, (at.y - from.y) as f64, (at.z - from.z) as f64]))
            })
            .filter(|(_, away)| *away <= radius)
            .collect();
        found.sort_by(|a, b| a.1.total_cmp(&b.1));
        found.into_iter().map(|(container, _)| container).collect()
    }
    fn chest_nearby(&self) -> bool {
        self.chest.borrow().is_some()
    }
    /** As the game has it: a torch gives 14, one level lost per block walked away from it. */
    fn light_at(&self, position: Position) -> Option<i64> {
        let mut level = self.ambient.get();
        for (key, block) in self.placed.borrow().iter() {
            if block != "torch" {
                continue;
            }
            let torch = cell_of(key);
            level = level.max(14 - (position.x - torch.x).abs() - (position.y - torch.y).abs() - (position.z - torch.z).abs());
        }
        Some(level)
    }
    fn whereabouts(&self, _position: Option<Position>) -> Whereabouts {
        // Standing within a few blocks of a spot of `biomes` is being in that biome.
        let here = self.here.get();
        let inside = self.biomes.borrow().iter().find(|(_, at)| js::hypot(&[(at.x - here.x) as f64, (at.z - here.z) as f64]) <= 24.0).map(|(name, _)| name.clone());
        Whereabouts { dimension: self.dimension.borrow().clone(), biome: inside.or_else(|| self.biome.borrow().clone()) }
    }
    fn biome_near(&self, words: &[String]) -> Option<Position> {
        self.biomes.borrow().iter().find(|(name, _)| in_biome(Some(name), words)).map(|(_, at)| *at)
    }
    fn vitals(&self) -> Vitals {
        Vitals { health: self.health.get(), food: self.hunger.get(), air: self.air.get(), night: self.night.get() }
    }
}

// ---- what an engine is given beside the game -------------------------------------

/** The game data of 1.21.1 behind a pointer that can be shared: what an engine is given (`data`, in `fake_game.ts`). */
struct Fixture;

impl GameData for Fixture {
    fn has_item(&self, name: &str) -> bool {
        data().has_item(name)
    }
    fn item_names(&self) -> &[ItemName] {
        data().item_names()
    }
    fn stack_size(&self, item: &str) -> i64 {
        data().stack_size(item)
    }
    fn is_block(&self, item: &str) -> bool {
        data().is_block(item)
    }
    fn is_walk_through(&self, block: &str) -> bool {
        data().is_walk_through(block)
    }
    fn recipes(&self, item: &str) -> &[vocab::Recipe] {
        data().recipes(item)
    }
    fn block_sources(&self, item: &str) -> &[vocab::BlockSource] {
        data().block_sources(item)
    }
    fn mob_sources(&self, item: &str) -> &[vocab::MobSource] {
        data().mob_sources(item)
    }
    fn smelt_inputs(&self, item: &str) -> &[ItemName] {
        data().smelt_inputs(item)
    }
}

thread_local! {
    static SHARED: Rc<dyn GameData> = Rc::new(Fixture);
}

/** `data()`, as an engine takes it: the same one for every engine of a thread, so that what is worked out of it is worked out once. */
pub fn shared_data() -> Rc<dyn GameData> {
    SHARED.with(Rc::clone)
}

/** What the engine notes of what it builds. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Noted {
    pub kind: String,
    pub at: Position,
    pub detail: Option<String>,
}

/** Where a test says the landmarks of a kind are, in a world: `Places.known`. */
pub type KnownPlaces = Rc<dyn Fn(&str, &str) -> Vec<Position>>;

/** The places as a map, plus what the engine notes of what it builds: the `Map` the TypeScript tests give an engine. */
#[derive(Default)]
pub struct FakePlaces {
    pub spots: RefCell<IndexMap<String, Position>>,
    pub noted: RefCell<Vec<Noted>>,
    /** None known, unless a test says otherwise. */
    pub known: RefCell<Option<KnownPlaces>>,
}

impl FakePlaces {
    /** `places.get(name)`, for a test. */
    pub fn at(&self, name: &str) -> Option<Position> {
        self.spots.borrow().get(name).copied()
    }

    /** `places.set(name, position)`, for a test. */
    pub fn put(&self, name: &str, position: Position) {
        self.spots.borrow_mut().insert(name.to_string(), position);
    }
}

impl vocab::Places for FakePlaces {
    fn get(&self, name: &str) -> Option<Position> {
        self.at(name)
    }
    fn set(&self, name: &str, position: Position, _where: Option<Whereabouts>, _source: Option<vocab::LandmarkSource>) {
        self.put(name, position);
    }
    fn note(&self, kind: &str, position: Position, _where: &Whereabouts, detail: Option<&str>) {
        self.noted.borrow_mut().push(Noted { kind: kind.to_string(), at: position, detail: detail.map(str::to_string) });
    }
    fn known(&self, kind: &str, dimension: &str) -> Vec<Position> {
        let known = self.known.borrow().clone();
        known.map(|known| known(kind, dimension)).unwrap_or_default()
    }
}

/** The rooms the bot dug, kept in memory only. */
#[derive(Default)]
pub struct FakeRooms {
    pub records: RefCell<Vec<vocab::RoomRecord>>,
}

impl vocab::Rooms for FakeRooms {
    fn last(&self) -> Option<vocab::RoomRecord> {
        self.records.borrow().last().cloned()
    }
    fn save(&self, record: vocab::RoomRecord) {
        self.records.borrow_mut().push(record);
    }
}
