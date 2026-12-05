use std::cell::RefCell;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use chrono::DateTime;
use indexmap::{IndexMap, IndexSet};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tasks::typebox::js_keys;
use vocab::chests::{items_of, may_take as may_take_from, with_opened, with_placed, ENDER};
use vocab::js::{hypot, is_space, trim};
use vocab::places::{find_place, place_key, places_view, site_at, site_by_key, site_label, sites_of, PlaceFound, PlacesView, Site, SAME_LANDMARK};
use vocab::{AccessRule, ContainerRecord, ContainerRef, ContainerSeen, Containers, ExecutorState, Landmark, LandmarkSource, Places, Position, RoomRecord, Rooms, Stance, TaskReport, Whereabouts};

use crate::js::{self, Clock};

pub const MAX_FACTS: usize = 30;
pub const CONSOLIDATED_FACTS: usize = 15;
const MAX_JOURNAL: usize = 30;
/** Past this, the oldest of what the bot built is forgotten; what the player named never is. */
const MAX_LANDMARKS: usize = 300;
/** Past this, the oldest rule on containers is forgotten. */
const MAX_RULES: usize = 50;
/** Past these, the oldest goes: deaths only count for a few minutes, an offer or a report this old was answered or said long ago. */
const MAX_DEATHS: usize = 10;
const MAX_SEARCHES: usize = 50;
const MAX_UNREPORTED: usize = 30;
/** Where a place written before dimensions were remembered most likely is. */
const OLD_DIMENSION: &str = "overworld";
/** The kind of a site that has become nothing yet (`places.rs`): one of those is not offered a name. */
const PLAIN_SITE: &str = "spot";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct JournalEntry {
    at: String,
    text: String,
}

/** A site the player was offered to name, by its kind and where it was: asked once, not at every task. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Offer {
    kind: String,
    at: Position,
    dimension: String,
    biome: Option<String>,
}

/** A long search the player was told about. `agreed`: they have spoken since, which is when the search may be sent. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct SearchOffer {
    item: String,
    agreed: bool,
}

/** The fields in the order TypeScript writes them: those of `empty()`, then whatever else the file held. */
#[derive(Debug, Clone, PartialEq, Serialize)]
struct Stored {
    facts: IndexMap<String, Vec<String>>,
    landmarks: Vec<Landmark>,
    offered: Vec<Offer>,
    /** Numbers the landmarks that have no name: "chest_3". */
    counter: i64,
    journal: Vec<JournalEntry>,
    /** The room dug last: what "at": "room", lighting and filling it back refer to. */
    room: Option<RoomRecord>,
    executor: ExecutorState,
    /** Blocks the bot put down itself ("x,y,z"): its own to break again after a restart. */
    own: Vec<String>,
    /** The containers it has opened, or put down, and what they held (see chests.rs). */
    containers: Vec<ContainerRecord>,
    /** What the bot's ender chest holds: the same in every ender chest. */
    ender: IndexMap<String, i64>,
    /** What it may take out of containers, in the order the player said it. */
    rules: Vec<AccessRule>,
    /** When the bot died lately, in milliseconds: two deaths close together stop everything, a restart in between or not. */
    deaths: Vec<i64>,
    /** The long searches the player was told about: one is only sent once they have answered. */
    searches: Vec<SearchOffer>,
    /** The tasks that ended and that the player has not been told about yet. */
    unreported: Vec<TaskReport>,
    /**
     * What this version does not know: TypeScript spreads the whole file over `empty()` and writes
     * it all back, so a field of a newer version outlives a run of an older one. So it does here.
     */
    #[serde(flatten)]
    other: Map<String, Value>,
}

fn empty() -> Stored {
    Stored {
        facts: IndexMap::new(),
        landmarks: Vec::new(),
        offered: Vec::new(),
        counter: 0,
        journal: Vec::new(),
        room: None,
        executor: ExecutorState { queue: Vec::new(), stance: Stance::Free },
        own: Vec::new(),
        containers: Vec::new(),
        ender: IndexMap::new(),
        rules: Vec::new(),
        deaths: Vec::new(),
        searches: Vec::new(),
        unreported: Vec::new(),
        other: Map::new(),
    }
}

/** `fact.trim().toLowerCase().replace(/[\s.!]+/g, ' ').trim()`. */
fn fact_key(fact: &str) -> String {
    let mut key = String::new();
    let mut in_gap = false;
    for letter in trim(fact).to_lowercase().chars() {
        if is_space(letter) || letter == '.' || letter == '!' {
            if !in_gap {
                key.push(' ');
            }
            in_gap = true;
        } else {
            key.push(letter);
            in_gap = false;
        }
    }
    trim(&key).to_string()
}

/** `new Date(ms).toISOString()`; empty for a time no calendar holds, where JavaScript throws. */
fn iso(ms: i64) -> String {
    DateTime::from_timestamp_millis(ms).map(|time| time.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()).unwrap_or_default()
}

/**
 * One field of the file, read into its type. TypeScript takes whatever the file holds for what it
 * should be; here a field that is not of its type cannot be held at all: it is left at its default,
 * and said (`unread`), so that the file is set aside before it is written over.
 */
fn field<T: DeserializeOwned>(fields: &mut Map<String, Value>, key: &str, fallback: T, unread: &mut Vec<String>) -> T {
    match fields.shift_remove(key) {
        None => fallback,
        Some(value) => serde_json::from_value(value).unwrap_or_else(|err| {
            unread.push(format!("\"{key}\" ({err})"));
            fallback
        }),
    }
}

/** A file of any version, brought to this one. */
fn migrate(stored: Value, unread: &mut Vec<String>) -> Stored {
    // Anything but an object has no field: as in TypeScript, where spreading a number or a list of no known field gives `empty()`.
    let mut fields = match stored {
        Value::Object(fields) => fields,
        _ => Map::new(),
    };
    // What files written by an older version hold, and this one no longer does.
    let places = fields.shift_remove("places");
    let rooms = fields.shift_remove("rooms");
    let blank = empty();
    let mut data = Stored {
        facts: field(&mut fields, "facts", blank.facts, unread),
        landmarks: field(&mut fields, "landmarks", blank.landmarks, unread),
        offered: field(&mut fields, "offered", blank.offered, unread),
        counter: field(&mut fields, "counter", blank.counter, unread),
        journal: field(&mut fields, "journal", blank.journal, unread),
        room: field(&mut fields, "room", blank.room, unread),
        executor: field(&mut fields, "executor", blank.executor, unread),
        own: field(&mut fields, "own", blank.own, unread),
        containers: field(&mut fields, "containers", blank.containers, unread),
        ender: field(&mut fields, "ender", blank.ender, unread),
        rules: field(&mut fields, "rules", blank.rules, unread),
        deaths: field(&mut fields, "deaths", blank.deaths, unread),
        searches: field(&mut fields, "searches", blank.searches, unread),
        unreported: field(&mut fields, "unreported", blank.unreported, unread),
        other: fields,
    };
    // Named places were bare positions: each becomes a spot the player named, most likely in the overworld.
    if let Some(Value::Object(places)) = places {
        for name in js_keys(&places) {
            if data.landmarks.iter().any(|landmark| landmark.name.as_deref() == Some(name.as_str())) {
                continue;
            }
            match serde_json::from_value::<Position>(places[name].clone()) {
                Ok(at) => data.landmarks.push(Landmark { id: name.clone(), kind: "mark".to_string(), name: Some(name.clone()), at, dimension: OLD_DIMENSION.to_string(), biome: None, source: LandmarkSource::Player, since: iso(0), detail: None }),
                Err(err) => unread.push(format!("\"places\".\"{name}\" ({err})")),
            }
        }
    }
    if let (Some(rooms), None) = (rooms, &data.room) {
        match serde_json::from_value::<Vec<RoomRecord>>(rooms) {
            Ok(rooms) => data.room = rooms.into_iter().last(),
            Err(err) => unread.push(format!("\"rooms\" ({err})")),
        }
    }
    data
}

/** `${path}${suffix}`. */
fn beside(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path.as_os_str());
    name.push(suffix);
    PathBuf::from(name)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MemoryOptions {
    /**
     * True when the bot may take from any container it has seen, unless a rule says otherwise;
     * false when it may only take from the ones it put down, and from those a rule opens.
     * Left out in TypeScript, it is true: so is the default here.
     */
    pub chests_open: bool,
}

impl Default for MemoryOptions {
    fn default() -> Self {
        MemoryOptions { chests_open: true }
    }
}

/**
 * What the companion keeps across sessions: facts about players, the landmarks the places are
 * made of, a short journal, and the task queue so that a restarted process resumes its work.
 * One small JSON file, rewritten on every change.
 *
 * It is shared (`Rc<Memory>`) between the companion, the engine (through `Places`, `Rooms`,
 * `Containers`) and the rules: every method takes `&self`, and no borrow of what is kept outlives
 * the call, so that what is read is handed out as a copy.
 */
pub struct Memory {
    path: PathBuf,
    data: RefCell<Stored>,
    chests_open: bool,
    clock: Clock,
    /** Told when the rules on chests change: whoever enforces them elsewhere (the body of the Rust bot) keeps a copy. */
    rules_changed: RefCell<Option<Rc<dyn Fn()>>>,
}

impl Memory {
    pub fn new(path: impl Into<PathBuf>, options: MemoryOptions) -> Self {
        Memory::with_clock(path, options, Rc::new(js::now))
    }

    /** With the clock the landmarks, the journal and the containers are dated by: `Date.now` in TypeScript. */
    pub fn with_clock(path: impl Into<PathBuf>, options: MemoryOptions, clock: Clock) -> Self {
        let path = path.into();
        let mut data = empty();
        if path.exists() {
            match fs::read_to_string(&path).map_err(|err| err.to_string()).and_then(|text| serde_json::from_str::<Value>(&text).map_err(|err| err.to_string())) {
                // `JSON.parse` of "null" is read, and then has no field to take: TypeScript throws there too.
                Ok(Value::Null) => eprintln!("Could not read {}, starting with an empty memory: the file holds null", path.display()),
                Ok(stored) => {
                    let mut unread = Vec::new();
                    data = migrate(stored, &mut unread);
                    if !unread.is_empty() {
                        // What could not be read is gone at the next change: the file as it was is kept beside it.
                        let aside = beside(&path, ".unread");
                        let kept = fs::copy(&path, &aside).map_or_else(|err| format!("and could not be set aside ({err})"), |_| format!("the file as it was is kept in {}", aside.display()));
                        eprintln!("Could not read {} of {}, left empty: {kept}", unread.join(", "), path.display());
                    }
                }
                Err(err) => eprintln!("Could not read {}, starting with an empty memory: {err}", path.display()),
            }
        }
        Memory { path, data: RefCell::new(data), chests_open: options.chests_open, clock, rules_changed: RefCell::new(None) }
    }

    fn now(&self) -> String {
        iso((self.clock)())
    }

    fn written(&self) -> io::Result<()> {
        if let Some(folder) = self.path.parent().filter(|folder| !folder.as_os_str().is_empty()) {
            fs::create_dir_all(folder)?;
        }
        // Write then rename: a crash in the middle never leaves a truncated file.
        let temporary = beside(&self.path, ".tmp");
        // Two spaces, as `JSON.stringify(data, null, 2)`.
        let text = serde_json::to_string_pretty(&*self.data.borrow()).map_err(io::Error::other)?;
        fs::write(&temporary, text)?;
        fs::rename(&temporary, &self.path)
    }

    fn write(&self) {
        // TypeScript throws here, into whatever was changing the memory. What was decided is still
        // held, and is written at the next change: saying so loses less than giving the task up.
        if let Err(err) = self.written() {
            eprintln!("Could not write {}: {err}", self.path.display());
        }
    }

    // ---- facts -------------------------------------------------------------------

    pub fn facts(&self, player: &str) -> Vec<String> {
        self.data.borrow().facts.get(player).cloned().unwrap_or_default()
    }

    /** Add facts about a player, skipping those already known. True when the list is due for consolidation. */
    pub fn add_facts(&self, player: &str, facts: &[String]) -> bool {
        let mut known = self.facts(player);
        let mut keys: IndexSet<String> = known.iter().map(|fact| fact_key(fact)).collect();
        for fact in facts {
            let key = fact_key(fact);
            if key.is_empty() || keys.contains(&key) {
                continue;
            }
            keys.insert(key);
            known.push(trim(fact).to_string());
        }
        let due = known.len() > MAX_FACTS;
        self.data.borrow_mut().facts.insert(player.to_string(), known);
        self.write();
        due
    }

    pub fn replace_facts(&self, player: &str, facts: &[String]) {
        self.data.borrow_mut().facts.insert(player.to_string(), facts.iter().take(MAX_FACTS).cloned().collect());
        self.write();
    }

    // ---- places ------------------------------------------------------------------

    pub fn landmarks(&self) -> Vec<Landmark> {
        self.data.borrow().landmarks.clone()
    }

    pub fn sites(&self) -> Vec<Site> {
        sites_of(&self.data.borrow().landmarks)
    }

    /** Every name that leads to a place, for the checks that want an exact one. */
    pub fn place_names(&self) -> Vec<String> {
        let mut names: IndexSet<String> = IndexSet::new();
        for landmark in &self.data.borrow().landmarks {
            names.insert(landmark.name.clone().unwrap_or_else(|| landmark.id.clone()));
        }
        for site in self.sites() {
            names.insert(site.key);
            names.extend(site.names);
        }
        names.into_iter().collect()
    }

    /** The place a player means by a word (see `find_place`). */
    pub fn find(&self, name: &str, position: Position, r#where: &Whereabouts) -> PlaceFound {
        find_place(name, &self.sites(), position, r#where)
    }

    pub fn view(&self, position: Position, r#where: &Whereabouts) -> PlacesView {
        places_view(&self.sites(), position, r#where)
    }

    /**
     * The site the bot stands in, when it has become something (a base, a farm) that has no name
     * yet and the player was never offered to name. Asking marks it as offered.
     */
    pub fn site_to_name(&self, position: Position, r#where: &Whereabouts) -> Option<Site> {
        let sites = self.sites();
        let site = site_at(&sites, position, r#where)?;
        if site.kind == PLAIN_SITE || !site.names.is_empty() {
            return None;
        }
        let offered = self.data.borrow().offered.iter().any(|offer| offer.kind == site.kind && offer.dimension == site.dimension && hypot(&[(offer.at.x - site.at.x) as f64, (offer.at.z - site.at.z) as f64]) <= site.radius);
        if offered {
            return None;
        }
        self.data.borrow_mut().offered.push(Offer { kind: site.kind.clone(), at: site.at, dimension: site.dimension.clone(), biome: site.biome.clone() });
        self.write();
        Some(site.clone())
    }

    /** How the model is told to name a site. */
    pub fn label(&self, site: &Site) -> String {
        site_label(site).to_string()
    }

    // ---- what the bot put down ---------------------------------------------------

    /** What `may_take` decides from: the rules, and whether a chest no rule names is open. */
    pub fn access(&self) -> (Vec<AccessRule>, bool) {
        (self.data.borrow().rules.clone(), self.chests_open)
    }

    /** Have `told` called each time the rules on chests change. */
    pub fn on_rules_changed(&self, told: impl Fn() + 'static) {
        *self.rules_changed.borrow_mut() = Some(Rc::new(told));
    }

    pub fn own_blocks(&self) -> Vec<String> {
        self.data.borrow().own.clone()
    }

    pub fn save_own_blocks(&self, keys: &[String]) {
        self.data.borrow_mut().own = keys.to_vec();
        self.write();
    }

    // ---- what the companion loop is in the middle of ---------------------------------
    // Kept here and not in the loop: a process that starts again owes the same reports, counts the
    // same deaths and holds the player to the same answers.

    pub fn deaths(&self) -> Vec<i64> {
        self.data.borrow().deaths.clone()
    }

    pub fn save_deaths(&self, times: &[i64]) {
        self.data.borrow_mut().deaths = times[times.len().saturating_sub(MAX_DEATHS)..].to_vec();
        self.write();
    }

    /** True when the player was told of this search and has spoken since. */
    pub fn search_agreed(&self, item: &str) -> bool {
        self.data.borrow().searches.iter().any(|offer| offer.item == item && offer.agreed)
    }

    /** The player is being told of this search: what they say next is their answer. Told once, it stays so. */
    pub fn offer_search(&self, item: &str) {
        {
            let mut data = self.data.borrow_mut();
            if data.searches.iter().any(|offer| offer.item == item) {
                return;
            }
            data.searches.push(SearchOffer { item: item.to_string(), agreed: false });
            let extra = data.searches.len().saturating_sub(MAX_SEARCHES);
            data.searches.drain(..extra);
        }
        self.write();
    }

    /** A player spoke: every search they were told of before is one they have now answered. */
    pub fn player_spoke(&self) {
        {
            let mut data = self.data.borrow_mut();
            if data.searches.iter().all(|offer| offer.agreed) {
                return;
            }
            for offer in &mut data.searches {
                offer.agreed = true;
            }
        }
        self.write();
    }

    pub fn unreported(&self) -> Vec<TaskReport> {
        self.data.borrow().unreported.clone()
    }

    pub fn save_unreported(&self, reports: &[TaskReport]) {
        // Nothing owed before or after: said at every answer, it is not worth a write.
        if reports.is_empty() && self.data.borrow().unreported.is_empty() {
            return;
        }
        self.data.borrow_mut().unreported = reports[reports.len().saturating_sub(MAX_UNREPORTED)..].to_vec();
        self.write();
    }

    /**
     * A normal launch: the queue and the conversation of the last run are dropped, and with them
     * what only made sense inside them, the reports owed and the searches offered. Deaths stay:
     * they count by the clock.
     */
    pub fn start_afresh(&self) {
        {
            let mut data = self.data.borrow_mut();
            data.executor = ExecutorState { queue: Vec::new(), stance: Stance::Free };
            data.searches = Vec::new();
            data.unreported = Vec::new();
        }
        self.write();
    }

    // ---- journal -----------------------------------------------------------------

    pub fn log(&self, text: &str) {
        let at = self.now();
        {
            let mut data = self.data.borrow_mut();
            data.journal.push(JournalEntry { at, text: text.to_string() });
            let extra = data.journal.len().saturating_sub(MAX_JOURNAL);
            data.journal.drain(..extra);
        }
        self.write();
    }

    /** The last `count` outcomes. As `slice(-count)` in TypeScript, where `-0` is 0: asked for none, it gives them all. */
    pub fn recent_journal(&self, count: usize) -> Vec<String> {
        let data = self.data.borrow();
        let from = if count == 0 { 0 } else { data.journal.len().saturating_sub(count) };
        data.journal[from..].iter().map(|entry| entry.text.clone()).collect()
    }

    // ---- executor ----------------------------------------------------------------

    pub fn executor_state(&self) -> ExecutorState {
        self.data.borrow().executor.clone()
    }

    pub fn save_executor_state(&self, state: ExecutorState) {
        self.data.borrow_mut().executor = state;
        self.write();
    }
}

impl Places for Memory {
    /** A named spot, a landmark by id, or a site by name or key. */
    fn get(&self, name: &str) -> Option<Position> {
        let key = place_key(name);
        if let Some(landmark) = self.data.borrow().landmarks.iter().find(|found| found.name.as_deref() == Some(key.as_str()) || found.id == key) {
            return Some(landmark.at);
        }
        let sites = self.sites();
        sites.iter().find(|site| site.names.contains(&key)).or_else(|| site_by_key(&sites, &key)).map(|site| site.at)
    }

    /** Name a spot: a spot of the same name is moved here. A name the player gives names the site it is in. */
    fn set(&self, name: &str, position: Position, r#where: Option<Whereabouts>, source: Option<LandmarkSource>) {
        let key = place_key(name);
        let r#where = r#where.unwrap_or_else(|| Whereabouts { dimension: OLD_DIMENSION.to_string(), biome: None });
        let since = self.now();
        {
            let mut data = self.data.borrow_mut();
            data.landmarks.retain(|landmark| landmark.name.as_deref() != Some(key.as_str()));
            data.landmarks.push(Landmark { id: key.clone(), kind: "mark".to_string(), name: Some(key), at: position, dimension: r#where.dimension, biome: r#where.biome, source: source.unwrap_or(LandmarkSource::Player), since, detail: None });
        }
        self.write();
    }

    /** Something meaningful was built. The same kind of thing again at the same spot is the same landmark. */
    fn note(&self, kind: &str, position: Position, r#where: &Whereabouts, detail: Option<&str>) {
        let since = self.now();
        {
            let mut data = self.data.borrow_mut();
            let same = data.landmarks.iter().position(|landmark| {
                landmark.kind == kind && landmark.dimension == r#where.dimension && hypot(&[(landmark.at.x - position.x) as f64, (landmark.at.y - position.y) as f64, (landmark.at.z - position.z) as f64]) <= SAME_LANDMARK as f64
            });
            let same = same.map(|index| data.landmarks.remove(index));
            let (id, since) = match same {
                Some(same) => (same.id, same.since),
                None => {
                    data.counter += 1;
                    (format!("{kind}_{}", data.counter), since)
                }
            };
            data.landmarks.push(Landmark {
                id,
                kind: kind.to_string(),
                name: None,
                at: position,
                dimension: r#where.dimension.clone(),
                biome: r#where.biome.clone(),
                source: LandmarkSource::Built,
                since,
                detail: detail.filter(|detail| !detail.is_empty()).map(str::to_string),
            });
            // Forget the oldest of what was built, never a name the player gave.
            while data.landmarks.len() > MAX_LANDMARKS {
                let Some(oldest) = data.landmarks.iter().position(|landmark| landmark.source == LandmarkSource::Built) else { break };
                data.landmarks.remove(oldest);
            }
        }
        self.write();
    }

    /** Where the landmarks of a kind are, in a world. */
    fn known(&self, kind: &str, dimension: &str) -> Vec<Position> {
        self.data.borrow().landmarks.iter().filter(|landmark| landmark.kind == kind && landmark.dimension == dimension).map(|landmark| landmark.at).collect()
    }
}

impl Rooms for Memory {
    fn last(&self) -> Option<RoomRecord> {
        self.data.borrow().room.clone()
    }

    fn save(&self, record: RoomRecord) {
        self.data.borrow_mut().room = Some(record);
        self.write();
    }
}

impl Containers for Memory {
    fn containers(&self, dimension: &str) -> Vec<ContainerRecord> {
        let data = self.data.borrow();
        data.containers.iter().filter(|record| record.dimension == dimension).map(|record| ContainerRecord { items: items_of(record, &data.ender).clone(), ..record.clone() }).collect()
    }

    fn opened(&self, seen: ContainerSeen) {
        let now = self.now();
        {
            let mut data = self.data.borrow_mut();
            if seen.block == ENDER {
                data.ender = seen.items.clone();
            }
            data.containers = with_opened(&data.containers, &seen, &now);
        }
        self.write();
    }

    fn placed(&self, block: &str, at: Position, dimension: &str) {
        {
            let mut data = self.data.borrow_mut();
            data.containers = with_placed(&data.containers, block, at, dimension);
        }
        self.write();
    }

    fn gone(&self, at: Position, dimension: &str) {
        let changed = {
            let mut data = self.data.borrow_mut();
            let before = data.containers.len();
            data.containers.retain(|record| !(record.dimension == dimension && record.at == at));
            data.containers.len() != before
        };
        if changed {
            self.write();
        }
    }

    fn may_take(&self, container: &ContainerRef, item: &str) -> bool {
        let data = self.data.borrow();
        let own: IndexSet<String> = data.own.iter().cloned().collect();
        may_take_from(&data.rules, self.chests_open, &own, container, item)
    }

    fn add_rule(&self, rule: AccessRule) {
        {
            let mut data = self.data.borrow_mut();
            // The same words said again: the earlier rule is replaced, so that the list stays what was last decided.
            data.rules.retain(|other| !(other.item == rule.item && other.area == rule.area));
            data.rules.push(rule);
            let extra = data.rules.len().saturating_sub(MAX_RULES);
            data.rules.drain(..extra);
        }
        self.write();
        // Cloned out first: what is told may read the memory again.
        let told = self.rules_changed.borrow().clone();
        if let Some(told) = told {
            told();
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use vocab::room::{Facing, RoomSpec};

    use super::*;

    fn file() -> (tempfile::TempDir, PathBuf) {
        let folder = tempfile::Builder::new().prefix("companion-").tempdir().expect("a folder");
        let path = folder.path().join("companion.json");
        (folder, path)
    }

    fn memory(path: &Path) -> Memory {
        Memory::new(path, MemoryOptions::default())
    }

    fn at(x: i64, z: i64) -> Position {
        Position::new(x, 64, z)
    }

    const CHEST_AT: Position = Position::new(3, 64, 4);

    fn chest() -> ContainerRef {
        ContainerRef { block: "chest".to_string(), at: CHEST_AT, dimension: "overworld".to_string() }
    }

    fn seen(block: &str, at: Position, items: &[(&str, i64)]) -> ContainerSeen {
        ContainerSeen { block: block.to_string(), at, dimension: "overworld".to_string(), items: items.iter().map(|(item, count)| (item.to_string(), *count)).collect() }
    }

    fn rule(item: &str, allowed: bool) -> AccessRule {
        AccessRule { item: Some(item.to_string()), area: None, allowed }
    }

    /** The two reports `fixtures/memory/write.ts` leaves owed. */
    fn owed() -> Vec<TaskReport> {
        serde_json::from_value(json!([
            { "outcome": "done", "task": { "type": "give", "items": "all", "count": null, "player": "louis" } },
            { "outcome": "blocked", "task": { "type": "obtain", "items": ["slime_ball"], "count": 1 }, "reason": "scarce", "subject": "slime_ball", "detail": "" },
        ]))
        .unwrap()
    }

    fn read(path: &Path) -> Value {
        serde_json::from_str(&fs::read_to_string(path).expect("written")).expect("JSON")
    }

    // ---- memory_chests.test.ts ---------------------------------------------------

    #[test]
    fn what_the_bot_saw_in_a_chest_and_the_rules_it_was_given_survive_a_restart() {
        let (_folder, path) = file();
        let first = memory(&path);
        first.opened(seen("chest", CHEST_AT, &[("diamond", 5)]));
        first.opened(seen("ender_chest", Position::new(9, 64, 9), &[("gold_ingot", 2)]));
        first.add_rule(rule("diamond", false));
        let second = memory(&path);
        assert_eq!(second.containers("overworld").into_iter().map(|record| json!(record.items)).collect::<Vec<_>>(), [json!({ "diamond": 5 }), json!({ "gold_ingot": 2 })]);
        assert!(!second.may_take(&chest(), "diamond"));
        assert!(second.may_take(&chest(), "bread"));
        assert_eq!(second.containers("the_nether"), []);
    }

    #[test]
    fn the_same_words_said_again_replace_the_rule_they_do_not_pile_up() {
        let (_folder, path) = file();
        let memory = memory(&path);
        memory.add_rule(rule("diamond", false));
        memory.add_rule(rule("diamond", true));
        assert!(memory.may_take(&chest(), "diamond"));
        assert_eq!(read(&path)["rules"], json!([{ "item": "diamond", "area": null, "allowed": true }]));
    }

    #[test]
    fn with_the_chests_closed_what_the_bot_put_down_itself_is_still_its_own() {
        let (_folder, path) = file();
        let memory = Memory::new(&path, MemoryOptions { chests_open: false });
        assert!(!memory.may_take(&chest(), "bread"));
        memory.save_own_blocks(&["3,64,4".to_string()]);
        assert!(memory.may_take(&chest(), "bread"));
    }

    #[test]
    fn a_file_written_before_containers_were_remembered_still_loads() {
        let (_folder, path) = file();
        fs::write(&path, json!({ "facts": { "louis": ["likes bread"] }, "landmarks": [], "offered": [], "counter": 0, "journal": [], "room": null, "executor": { "queue": [], "stance": { "kind": "free" } }, "own": [] }).to_string()).unwrap();
        let memory = memory(&path);
        assert_eq!(memory.facts("louis"), ["likes bread"]);
        assert_eq!(memory.containers("overworld"), []);
        assert!(memory.may_take(&chest(), "bread"));
    }

    #[test]
    fn what_the_loop_was_in_the_middle_of_survives_a_restart_and_a_file_written_before_it_was_kept_still_loads() {
        let (_folder, path) = file();
        // A file of before: nothing died, nothing was offered, nothing is owed.
        fs::write(&path, json!({ "facts": { "louis": ["likes bread"] }, "executor": { "queue": [], "stance": { "kind": "free" } }, "own": [] }).to_string()).unwrap();
        let first = memory(&path);
        assert_eq!((first.deaths(), first.search_agreed("carrot"), first.unreported()), (vec![], false, vec![]));
        assert_eq!(first.facts("louis"), ["likes bread"]);

        first.save_deaths(&[1000, 2000]);
        first.offer_search("carrot");
        first.save_unreported(&owed());
        // Told of it, and not heard from since: not agreed to yet, whichever process asks.
        assert!(!memory(&path).search_agreed("carrot"));
        first.player_spoke();
        first.offer_search("slime_ball");
        let second = memory(&path);
        assert_eq!(second.deaths(), [1000, 2000]);
        assert!(second.search_agreed("carrot") && !second.search_agreed("slime_ball"));
        assert_eq!(second.unreported(), owed());
        assert_eq!(read(&path)["searches"], json!([{ "item": "carrot", "agreed": true }, { "item": "slime_ball", "agreed": false }]));

        // A normal launch drops what belonged to the queue and the conversation; the deaths count by the clock.
        second.start_afresh();
        let third = memory(&path);
        assert_eq!((third.deaths(), third.search_agreed("carrot"), third.unreported()), (vec![1000, 2000], false, vec![]));
        assert_eq!(third.facts("louis"), ["likes bread"]);
    }

    #[test]
    fn a_chest_gone_is_forgotten_and_kept_so() {
        let (_folder, path) = file();
        let first = memory(&path);
        first.opened(seen("chest", CHEST_AT, &[("bread", 1)]));
        first.gone(CHEST_AT, "overworld");
        assert_eq!(memory(&path).containers("overworld"), []);
    }

    // ---- places.test.ts ----------------------------------------------------------

    #[test]
    fn memory_old_named_places_and_rooms_are_carried_over_built_things_merge_a_site_is_offered_once() {
        let (_folder, path) = file();
        let room = json!({ "room": { "width": 3, "length": 3, "height": 3, "depth": 0 }, "site": { "origin": at(0, 0), "facing": "north" }, "dug": [] });
        fs::write(&path, json!({ "places": { "home": at(1, 2) }, "rooms": [room, room] }).to_string()).unwrap();
        let memory = memory(&path);
        assert_eq!(memory.get("home"), Some(at(1, 2)));
        assert_eq!(memory.last(), Some(RoomRecord { room: RoomSpec { width: 3, length: 3, height: 3, depth: 0 }, site: vocab::room::Site { origin: at(0, 0), facing: Facing::North }, dug: vec![] }));
        assert_eq!(json!(memory.last()), room);

        let plains = Whereabouts { dimension: "overworld".to_string(), biome: Some("plains".to_string()) };
        memory.note("chest", at(5, 5), &plains, None);
        memory.note("chest", at(6, 5), &plains, None); // the other half of a double chest
        memory.note("bed", at(3, 3), &plains, None);
        assert_eq!(memory.landmarks().iter().filter(|found| found.kind == "chest").count(), 1);
        // Named "home" by the player, it is not offered to be named again.
        assert_eq!(memory.site_to_name(at(4, 4), &plains), None);

        memory.note("chest", at(300, 0), &plains, None);
        memory.note("bed", at(301, 0), &plains, None);
        assert_eq!(memory.site_to_name(at(300, 1), &plains).map(|site| site.kind), Some("base".to_string()));
        assert_eq!(memory.site_to_name(at(300, 1), &plains), None);
        // By its key, or by the name it is then given.
        // A site leads to one of its own spots, the most central one.
        assert!([300, 301].contains(&memory.get("base@chest_3").map_or(0, |spot| spot.x)));
        memory.set("Camp Nord", at(300, 2), Some(plains.clone()), None);
        assert_eq!(Memory::new(&path, MemoryOptions::default()).find("camp nord", at(0, 0), &plains), PlaceFound::One { key: "camp_nord".to_string(), dimension: "overworld".to_string() });
    }

    // ---- the file, as both bots read and write it --------------------------------

    /** `fixtures/memory/written_by_typescript.json` is written by `fixtures/memory/write.ts`, with the `Memory` of TypeScript. */
    const WRITTEN_BY_TYPESCRIPT: &str = include_str!("../fixtures/memory/written_by_typescript.json");

    #[test]
    fn a_file_written_by_the_typescript_bot_is_read_and_written_back_as_it_was() {
        let (_folder, path) = file();
        fs::write(&path, WRITTEN_BY_TYPESCRIPT).unwrap();
        let memory = memory(&path);
        // Nothing of it was left unread.
        assert!(!beside(&path, ".unread").exists());
        // Any change writes the whole file: one that changes nothing writes it as it was read.
        memory.save_own_blocks(&memory.own_blocks());
        let before: Value = serde_json::from_str(WRITTEN_BY_TYPESCRIPT).unwrap();
        assert_eq!(read(&path), before);
        assert!(!beside(&path, ".tmp").exists());
        // The fields of the file come in the order TypeScript writes them, with its two spaces.
        let text = fs::read_to_string(&path).unwrap();
        assert_eq!(read(&path).as_object().unwrap().keys().collect::<Vec<_>>(), before.as_object().unwrap().keys().collect::<Vec<_>>());
        assert!(text.starts_with("{\n  \"facts\": {\n    \"1234\": [\n      \"plays at night\"\n    ],\n    \"louis\": [\n      \"likes bread\","));
        assert!(!text.ends_with('\n'));

        // And it is read as what it means.
        assert_eq!(memory.facts("louis"), ["likes bread", "parle français: « ça va ? »"]);
        assert_eq!(memory.get("camp nord"), Some(Position::new(300, 64, 2)));
        assert_eq!(memory.known("chest", "overworld"), [Position::new(6, 64, 5), Position::new(300, 64, 0)]);
        assert_eq!(memory.landmarks().iter().find(|landmark| landmark.kind == "field").and_then(|field| field.detail.clone()), Some("wheat".to_string()));
        assert_eq!(memory.recent_journal(2), ["obtain 4 oak_log: done", "build: blocked (missing_blocks)"]);
        assert_eq!(memory.executor_state().queue.iter().map(vocab::Task::kind).collect::<Vec<_>>(), ["obtain", "build", "script", "dig", "give"]);
        assert_eq!(memory.executor_state().stance, Stance::Follow { player: "louis".to_string() });
        assert_eq!(memory.own_blocks(), ["3,64,4", "6,64,5"]);
        assert_eq!(memory.last().map(|record| record.dug.len()), Some(2));
        assert_eq!(memory.containers("overworld").iter().map(|record| json!(record.items)).collect::<Vec<_>>(), [json!({}), json!({ "diamond": 5, "bread": 2 }), json!({ "gold_ingot": 2 })]);
        assert!(!memory.may_take(&chest(), "diamond"));
        // Within eight blocks of that chest nothing may be taken; further away, anything but diamonds.
        let chest_at = |at: Position| ContainerRef { block: "chest".to_string(), at, dimension: "overworld".to_string() };
        assert!(!memory.may_take(&chest_at(Position::new(1, 64, 1)), "bread"));
        assert!(memory.may_take(&chest_at(Position::new(100, 64, 100)), "bread"));
        assert!(!memory.may_take(&chest_at(Position::new(100, 64, 100)), "diamond"));
        // What the loop was in the middle of: one death, a search agreed to and one only offered, two reports owed.
        assert_eq!(memory.deaths(), [1_700_000_000_000]);
        assert!(memory.search_agreed("carrot") && !memory.search_agreed("slime_ball"));
        assert_eq!(memory.unreported(), owed());
    }

    #[test]
    fn the_same_calls_write_the_file_the_typescript_bot_writes() {
        // The calls of `fixtures/memory/write.ts`, one for one, at the time it pretends it is.
        let (_folder, path) = file();
        let time = Rc::new(std::cell::Cell::new(1_700_000_000_000_i64));
        let clock = {
            let time = Rc::clone(&time);
            // Each reading of the clock is a second later, as in the script.
            Rc::new(move || {
                time.set(time.get() + 1000);
                time.get()
            })
        };
        let memory = Memory::with_clock(&path, MemoryOptions::default(), clock);
        let plains = Whereabouts { dimension: "overworld".to_string(), biome: Some("plains".to_string()) };
        let text = |list: &[&str]| list.iter().map(|fact| fact.to_string()).collect::<Vec<_>>();
        assert!(!memory.add_facts("louis", &text(&["likes bread", " Likes   bread! ", "parle français: « ça va ? »", " . "])));
        memory.add_facts("1234", &text(&["plays at night"]));
        memory.note("chest", at(5, 5), &plains, None);
        memory.note("chest", at(6, 5), &plains, None);
        memory.note("bed", at(3, 3), &plains, None);
        memory.note("field", at(60, 0), &plains, Some("wheat"));
        memory.note("nether_portal", at(0, 0), &Whereabouts { dimension: "the_nether".to_string(), biome: None }, Some(""));
        memory.note("chest", at(300, 0), &plains, None);
        memory.note("bed", at(301, 0), &plains, None);
        assert_eq!(memory.site_to_name(at(300, 1), &plains).map(|site| site.key), Some("base@chest_5".to_string()));
        memory.set("Camp Nord", Position::new(300, 64, 2), Some(plains.clone()), None);
        memory.set("pen.center", at(70, 4), None, Some(LandmarkSource::Pattern));
        memory.log("obtain 4 oak_log: done");
        memory.log("build: blocked (missing_blocks)");
        memory.save(serde_json::from_value(json!({ "room": { "width": 5, "length": 7, "height": 3, "depth": 6 }, "site": { "origin": at(0, 0), "facing": "west" }, "dug": [{ "x": 1, "y": 60, "z": 0 }, { "x": 1, "y": 61, "z": 0 }] })).unwrap());
        memory.save_own_blocks(&text(&["3,64,4", "6,64,5"]));
        memory.placed("barrel", Position::new(6, 64, 5), "overworld");
        memory.opened(seen("chest", CHEST_AT, &[("diamond", 5), ("bread", 2)]));
        memory.opened(seen("ender_chest", Position::new(9, 64, 9), &[("gold_ingot", 2)]));
        memory.placed("chest", Position::new(1, 70, 1), "the_nether");
        memory.gone(Position::new(1, 70, 1), "the_nether");
        memory.add_rule(rule("diamond", true));
        memory.add_rule(AccessRule { item: None, area: Some(vocab::AccessArea { dimension: "overworld".to_string(), at: CHEST_AT, radius: 8 }), allowed: false });
        memory.add_rule(rule("diamond", false));
        memory.save_deaths(&[1_700_000_000_000]);
        memory.offer_search("carrot");
        memory.player_spoke();
        memory.offer_search("slime_ball");
        memory.offer_search("carrot");
        memory.save_unreported(&owed());
        let queue = serde_json::from_str::<Value>(WRITTEN_BY_TYPESCRIPT).unwrap()["executor"].clone();
        memory.save_executor_state(serde_json::from_value(queue).unwrap());

        // The same value. Not the same text: a landmark's fields and the players of `facts` are not written in the same order (see the report of the port).
        assert_eq!(read(&path), serde_json::from_str::<Value>(WRITTEN_BY_TYPESCRIPT).unwrap());
    }

    // ---- what the types of Rust add to "old files keep loading" -------------------

    #[test]
    fn a_field_of_a_newer_version_is_kept_and_one_that_cannot_be_read_sets_the_file_aside() {
        let (_folder, path) = file();
        fs::write(&path, json!({ "facts": { "louis": ["likes bread"] }, "seen": { "ores": [1, 2] }, "counter": 7 }).to_string()).unwrap();
        let first = memory(&path);
        first.log("done");
        assert_eq!(read(&path)["seen"], json!({ "ores": [1, 2] }));
        assert_eq!(read(&path)["counter"], json!(7));
        assert_eq!(read(&path).as_object().unwrap().keys().next_back().map(String::as_str), Some("seen"));
        assert!(!beside(&path, ".unread").exists());

        // A list where a count is expected: the rest is read, and the file as it was is kept.
        let odd = json!({ "facts": { "louis": ["likes bread"] }, "counter": [], "own": ["1,2,3"] }).to_string();
        fs::write(&path, &odd).unwrap();
        let second = memory(&path);
        assert_eq!(second.facts("louis"), ["likes bread"]);
        assert_eq!(second.own_blocks(), ["1,2,3"]);
        assert_eq!(fs::read_to_string(beside(&path, ".unread")).unwrap(), odd);

        // Not JSON at all: an empty memory, as in TypeScript.
        fs::write(&path, "{ nope").unwrap();
        assert_eq!(memory(&path).facts("louis"), Vec::<String>::new());
    }

    #[test]
    fn facts_are_told_apart_by_their_words_and_the_journal_keeps_the_last_ones() {
        let (_folder, path) = file();
        let memory = memory(&path);
        assert_eq!(fact_key("  Likes\u{a0} bread!! "), "likes bread");
        assert_eq!(fact_key("ÉTÉ. Été"), "été été");
        let many: Vec<String> = (0..MAX_FACTS + 1).map(|index| format!("fact {index}")).collect();
        assert!(!memory.add_facts("louis", &many[..MAX_FACTS]));
        assert!(memory.add_facts("louis", &many));
        memory.replace_facts("louis", &many);
        assert_eq!(memory.facts("louis").len(), MAX_FACTS);
        for index in 0..MAX_JOURNAL + 5 {
            memory.log(&format!("task {index}"));
        }
        assert_eq!(memory.recent_journal(2), ["task 33", "task 34"]);
        assert_eq!(memory.recent_journal(100).len(), MAX_JOURNAL);
        // `slice(-0)` of JavaScript.
        assert_eq!(memory.recent_journal(0).len(), MAX_JOURNAL);
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
    }
}
