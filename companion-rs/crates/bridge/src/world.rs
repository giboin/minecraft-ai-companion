//! `WorldView` asked of the body: each method is one question on the line, answered by
//! `createWorldView` of `src/companion/adapter.ts`. Nothing is worked out here.
use std::cell::RefCell;
use std::rc::Rc;

use indexmap::IndexMap;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use vocab::room::Facing;
use vocab::{BlockLookup, BlockName, ContainerAt, Creatures, FireResistance, Inventory, Position, Surroundings, Threat, Vitals, Whereabouts, WorldView};

use crate::link::Link;
use crate::protocol::Port;

/// The world as the body sees it.
pub struct BodyWorld {
    link: Link,
}

/// What ends the bot when its body no longer answers. Set once by whoever owns the process, which has a
/// journal to write and may start again; until then the process simply exits.
type LostHandler = Box<dyn Fn(&str) + Send + Sync>;
static LOST: std::sync::OnceLock<LostHandler> = std::sync::OnceLock::new();

/// Say what to do when the body is lost. The handler is expected not to return; if it does, the process exits.
pub fn on_lost(handler: impl Fn(&str) + Send + Sync + 'static) {
    // Only the first owner is heard: a process has one end.
    let _ = LOST.set(Box::new(handler));
}

/// The engine cannot go on without its senses, and the port has no way to say "I do not know":
/// a body that no longer answers ends the bot, as a lost connection ends the Node one.
fn lost(err: anyhow::Error) -> ! {
    let why = format!("the body no longer answers: {err:#}");
    eprintln!("[bridge] {why}");
    if let Some(handler) = LOST.get() {
        handler(&why);
    }
    std::process::exit(1);
}

/// Whole numbers written with a fraction (a position not floored on the way) are floored here: the ports speak in blocks.
fn whole(value: Value) -> Value {
    match value {
        Value::Number(number) if number.is_f64() => number.as_f64().map(|n| json!(n.floor() as i64)).unwrap_or(Value::Null),
        Value::Array(values) => Value::Array(values.into_iter().map(whole).collect()),
        Value::Object(fields) => Value::Object(fields.into_iter().map(|(key, value)| (key, whole(value))).collect()),
        other => other,
    }
}

impl BodyWorld {
    pub fn new(link: Link) -> BodyWorld {
        BodyWorld { link }
    }

    fn raw(&self, method: &str, args: Vec<Value>) -> Value {
        self.link.ask(Port::World, method, args).unwrap_or_else(|err| lost(err))
    }

    /// An answer in blocks and counts.
    fn ask<T: DeserializeOwned>(&self, method: &str, args: Vec<Value>) -> T {
        let value = whole(self.raw(method, args));
        serde_json::from_value(value).unwrap_or_else(|err| lost(anyhow::anyhow!("world.{method} answered something unexpected: {err}")))
    }

    /// An answer that is a distance: kept as it is.
    fn measure(&self, method: &str, args: Vec<Value>) -> Option<f64> {
        self.raw(method, args).as_f64()
    }
}

/// One of the three lookups of a look around. The answers are kept: whoever holds the look around
/// reasons on one picture of the world, as with the lookups of the adapter.
struct Lookup {
    link: Link,
    which: &'static str,
    has: RefCell<IndexMap<String, bool>>,
    distance: RefCell<IndexMap<String, Option<f64>>>,
    tells_distance: bool,
}

impl Lookup {
    fn of(link: &Link, which: &'static str, tells_distance: bool) -> Rc<dyn BlockLookup> {
        Rc::new(Lookup { link: link.clone(), which, has: RefCell::default(), distance: RefCell::default(), tells_distance })
    }

    fn put(&self, question: &str, subject: Value) -> Value {
        self.link.ask(Port::World, "lookup", vec![json!(self.which), json!(question), subject]).unwrap_or_else(|err| lost(err))
    }
}

impl BlockLookup for Lookup {
    fn scan(&self, blocks: &[BlockName]) {
        if !self.tells_distance {
            return;
        }
        let unknown: Vec<&BlockName> = blocks.iter().filter(|block| !self.has.borrow().contains_key(*block)).collect();
        if !unknown.is_empty() {
            self.put("scan", json!(unknown));
        }
    }

    fn has(&self, block: &str) -> bool {
        if let Some(known) = self.has.borrow().get(block) {
            return *known;
        }
        let answer = self.put("has", json!(block)).as_bool().unwrap_or(false);
        self.has.borrow_mut().insert(block.to_string(), answer);
        answer
    }

    fn distance(&self, block: &str) -> Option<f64> {
        if !self.tells_distance {
            return None;
        }
        if let Some(known) = self.distance.borrow().get(block) {
            return *known;
        }
        let answer = self.put("distance", json!(block)).as_f64();
        self.distance.borrow_mut().insert(block.to_string(), answer);
        answer
    }
}

impl WorldView for BodyWorld {
    fn inventory(&self) -> Inventory {
        self.ask("inventory", vec![])
    }
    fn worn(&self) -> Inventory {
        self.ask("worn", vec![])
    }
    fn light(&self) -> i64 {
        self.ask("light", vec![])
    }
    fn surroundings(&self) -> Surroundings {
        Surroundings {
            nearby_blocks: Lookup::of(&self.link, "nearbyBlocks", true),
            stations: Lookup::of(&self.link, "stations", false),
            nearby_mobs: Lookup::of(&self.link, "nearbyMobs", false),
        }
    }
    fn position(&self) -> Position {
        self.ask("position", vec![])
    }
    fn distance_to_player(&self, player: &str) -> Option<f64> {
        self.measure("distanceToPlayer", vec![json!(player)])
    }
    fn player_position(&self, player: &str) -> Option<Position> {
        self.ask("playerPosition", vec![json!(player)])
    }
    fn nearest_block(&self, blocks: &[BlockName]) -> Option<Position> {
        self.ask("nearestBlock", vec![json!(blocks)])
    }
    fn creatures(&self, mob: &str, near: Option<Position>, within: f64) -> Creatures {
        self.ask("creatures", vec![json!(mob), json!(near), json!(within)])
    }
    fn hostiles(&self, range: f64) -> i64 {
        self.ask("hostiles", vec![json!(range)])
    }
    fn fire_resistance(&self) -> FireResistance {
        self.ask("fireResistance", vec![])
    }
    fn cover_near(&self) -> bool {
        self.ask("coverNear", vec![])
    }
    fn threats(&self, range: f64) -> Vec<Threat> {
        // `angry` comes as true or as nothing at all.
        let mut threats = self.raw("threats", vec![json!(range)]);
        for threat in threats.as_array_mut().into_iter().flatten() {
            if threat.get("angry").is_some_and(Value::is_null) {
                threat.as_object_mut().map(|fields| fields.remove("angry"));
            }
        }
        serde_json::from_value(whole(threats)).unwrap_or_else(|err| lost(anyhow::anyhow!("world.threats answered something unexpected: {err}")))
    }
    fn niche_near(&self) -> bool {
        self.ask("nicheNear", vec![])
    }
    fn chest_nearby(&self) -> bool {
        self.ask("chestNearby", vec![])
    }
    fn containers_around(&self, near: Option<Position>, radius: f64) -> Vec<ContainerAt> {
        self.ask("containersAround", vec![json!(near), json!(radius)])
    }
    fn vitals(&self) -> Vitals {
        self.ask("vitals", vec![])
    }
    fn facing(&self) -> Facing {
        self.ask("facing", vec![])
    }
    fn block_at(&self, position: Position) -> Option<BlockName> {
        self.ask("blockAt", vec![json!(position)])
    }
    fn open_space(&self, from: Position, limit: i64) -> Option<Vec<Position>> {
        self.ask("openSpace", vec![json!(from), json!(limit)])
    }
    fn solid_count(&self, cells: &[Position]) -> i64 {
        self.ask("solidCount", vec![json!(cells)])
    }
    fn light_at(&self, position: Position) -> Option<i64> {
        self.ask("lightAt", vec![json!(position)])
    }
    fn whereabouts(&self, position: Option<Position>) -> Whereabouts {
        // Left out, not null: the adapter reads "no position" as where the bot stands.
        self.ask("whereabouts", position.map(|at| vec![json!(at)]).unwrap_or_default())
    }
    fn biome_near(&self, words: &[String]) -> Option<Position> {
        self.ask("biomeNear", vec![json!(words)])
    }
}
