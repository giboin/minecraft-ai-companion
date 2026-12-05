// ---- tasks: what was asked, as a condition -----------------------------------
use once_cell::sync::Lazy;
use regex::Regex;
use seed::{compass, BIOME_RADIUS, LOCATE_RADIUS};
use vocab::chests::{PLACE_RADIUS, PLAYER_RADIUS};
use vocab::crops::CROPS;
use vocab::js;
use vocab::livestock::PEN_REACH;
use vocab::room::{covers_of, fill_columns, open_ground_problem, room_cells, under_ground, Site};
use vocab::scarce::{habitat_of, in_biome};
use vocab::{
    AccessArea, AccessRule, BreedGoal, BreedTask, BuildLocation, DigLocation, DigTask, ExecutorEvent, HeadingSource, HerdTask, ItemSelection, LandmarkSource, LocateTask, ObtainTask, Position, ReserveTask, RoomRecord, ScriptGoal, ScriptTask, StoreTask,
    Stump, TakeTask, Task, TaskBlockReason, Work,
};

use super::{cell, CellWork, Engine, Run, STEP_PAUSE_MS};
use crate::model::{all, dist, has, holds, Age, Atom, Condition, Recipient, State, Target, AIR};
use crate::perception::{perceive, PerceptionDeps};
use crate::planner::{plan, PlanResult};
use crate::verdict::{blocked, Verdict};

/** What a plan does to get things: such a plan is worked out with what is in sight. */
const FETCHES: [&str; 8] = ["explore", "prospect", "mine", "hunt", "put", "craft", "smelt", "collect"];
/** Time given to the inventory to catch up with a gesture. */
pub(super) const SETTLE_MS: u64 = 2500;
pub(super) const MAX_STEP_FAILURES: i64 = 3;
const PICKUP_MS: u64 = 3000;
/** A long walk to a column: how many legs at most, how little a leg may gain, and how many in a row may gain that little. */
const MAX_LEGS: i64 = 40;
const MIN_LEG_GAIN: f64 = 8.0;
const MAX_STALLS: i64 = 3;
/** How far around the bot the chest a player means is looked for, when no place is named. */
const CHEST_SEARCH: f64 = 24.0;
/** "All of it": more than any chest holds. */
const EVERYTHING: i64 = 3456;
/** How close to a spot animals have to stand to be there. */
const HERD_ARRIVAL: f64 = 4.0;
/** How far around the bot animals are counted when no place is named, as the check of the turn does. */
const HERD_RANGE: f64 = 48.0;
/** Seeds kept back when everything is given away or stored: enough to start a field again. */
const SEED_RESERVE: i64 = 8;
pub(super) const ARRIVAL_DISTANCE: f64 = 4.0;
/** Nearer than this, a habitat is just where the search spirals to: no walk of its own, nothing to announce. */
const HEADING_MIN: f64 = 60.0;
/** What digging leaves in the bags and that fills a hole without falling or flowing. */
const FILLERS: [&str; 10] = ["cobblestone", "dirt", "stone", "deepslate", "cobbled_deepslate", "granite", "diorite", "andesite", "tuff", "netherrack"];

pub(super) fn is_filler(item: &str) -> bool {
    FILLERS.contains(&item)
}

/** What the log of a brick says when it did not do its one thing. */
static BRICK_FAILED: Lazy<Regex> = Lazy::new(|| Regex::new(r"failed \(|Usage: !brick|no \S+ within").expect("a pattern"));

/** What a far search did about the habitat of what it looks for. */
pub(super) enum Headed {
    /** Nowhere to head for: the spiral goes on, and looks again at the next hop. */
    None,
    /** The seed itself found nothing: asking it costs seconds, and the answer does not change. */
    Nowhere,
    Went,
    /** The walk there ended the search: cancelled, or blocked. */
    Ended(Verdict),
}

/** What `pursue` may be told of the condition it makes true. */
#[derive(Debug, Clone, Default)]
pub(super) struct Pursuit {
    pub work: Option<CellWork>,
    pub subject: Option<String>,
    pub patience: Option<i64>,
    pub far: bool,
    pub sow_back: bool,
}

impl Pursuit {
    pub(super) fn about(subject: impl Into<String>) -> Pursuit {
        Pursuit { subject: Some(subject.into()), ..Pursuit::default() }
    }
}

fn near(pos: Position, within: f64) -> Condition {
    Condition::Atom(Atom::Near { to: Target::Pos(pos), within })
}

/** A column of the seed, or of the loaded chunks, a search heads for. */
struct Found {
    what: String,
    x: i64,
    z: i64,
    source: HeadingSource,
}

impl Engine {
    pub(super) fn perceive(&self, conditions: &[Condition], sight: bool) -> State {
        let ledger = self.ledger.borrow();
        let placed: Vec<String> = self.stations.borrow().iter().map(|station| station.block.clone()).collect();
        let places = &self.deps.places;
        let portals = |dimension: &str| places.known("nether_portal", dimension);
        perceive(
            conditions,
            &PerceptionDeps { world: &*self.deps.world, know: &self.know, ledger: Some(&ledger), placed: &placed, stations_from_bags: self.clumsy.get(), far: self.far.get(), containers: Some(&*self.deps.containers), portals: Some(&portals), sight },
        )
    }

    /**
     * Perceive and plan, looking around only when the plan needs to: first from the bags and the
     * cells alone, and again with what is in sight when that plan has something to fetch or make.
     */
    pub(super) fn perceive_and_plan(&self, goal: &Condition) -> (State, PlanResult) {
        let blind = self.perceive(std::slice::from_ref(goal), false);
        let first = plan(goal, &blind, &self.know);
        if first.ok() && !first.actions().iter().any(|action| FETCHES.contains(&action.op().as_str())) {
            return (blind, first);
        }
        let state = self.perceive(std::slice::from_ref(goal), true);
        let planned = plan(goal, &state, &self.know);
        (state, planned)
    }

    /** A fresh counter in the ledger. */
    fn entry(&self) -> String {
        self.entries.set(self.entries.get() + 1);
        format!("e{}", self.entries.get())
    }

    /** A tree begun: it counts from now on and its saplings are owed, written down at once, whatever becomes of the gesture. */
    pub(super) fn owe(&self, stump: Stump) {
        let Some(task) = self.head() else { return };
        let Work::Obtain(obtain) = &task.work else { return };
        let mut owing = obtain.clone();
        owing.felled = Some(obtain.felled.unwrap_or(0) + 1);
        if !stump.feet.is_empty() {
            let mut stumps = obtain.stumps.clone().unwrap_or_default();
            stumps.push(stump);
            owing.stumps = Some(stumps);
        }
        self.set_head(task.with_work(Work::Obtain(owing)));
        self.persist();
    }

    /**
     * Whole trees felled and sown back, the way a player does it: one tree, then its saplings
     * (looked for in its own leaves by the gesture, further off here when those gave none) put
     * back at its foot; then the next tree. Trees are counted, not logs. What is owed is sown
     * first, so that a restart or a reflex in the middle leaves no tree behind.
     */
    async fn fell(&self, task: &ObtainTask, run: &Run) -> Verdict {
        loop {
            let Some(current) = self.head() else { return Verdict::Cancelled };
            let Work::Obtain(obtain) = &current.work else { return Verdict::Cancelled };
            let stumps = obtain.stumps.clone().unwrap_or_default();
            if let Some((stump, rest)) = stumps.split_first() {
                let sapling = [stump.sapling.clone()];
                let goal = all(stump.feet.iter().map(|foot| Condition::Atom(cell(*foot, &sapling))).collect());
                let sown = self.pursue(goal, run, Pursuit::about(stump.sapling.clone())).await;
                if sown == Verdict::Cancelled {
                    return sown;
                }
                let mut settled = obtain.clone();
                settled.stumps = if rest.is_empty() { None } else { Some(rest.to_vec()) };
                self.set_head(current.with_work(Work::Obtain(settled)));
                self.persist();
                if sown != Verdict::Done {
                    return sown;
                }
                continue;
            }
            let felled = obtain.felled.unwrap_or(0);
            if felled >= task.trees.unwrap_or(1) {
                return Verdict::Done;
            }
            // One more log is one more tree: the gesture sees through the tree it begins.
            let inventory = self.deps.world.inventory();
            let carried: i64 = task.items.iter().map(|item| inventory.get(item).copied().unwrap_or(0)).sum();
            let verdict = self.pursue(has(&task.items, carried + 1).into(), run, Pursuit { sow_back: true, ..Pursuit::default() }).await;
            if verdict != Verdict::Done {
                return verdict;
            }
            // Logs that came from no tree the gesture could tell (a giant, taken log by log) count as one all the same: the task ends.
            if let Some(after) = self.head() {
                if let Work::Obtain(now) = &after.work {
                    if now.felled.unwrap_or(0) == felled {
                        self.set_head(after.with_work(Work::Obtain(ObtainTask { felled: Some(felled + 1), ..now.clone() })));
                        self.persist();
                    }
                }
            }
        }
    }

    pub(super) async fn run_task(&self, task: &Task, run: &Run) -> Verdict {
        let (world, places) = (&self.deps.world, &self.deps.places);
        match &task.work {
            Work::Obtain(obtain) => {
                if obtain.trees.is_some_and(|trees| trees != 0) {
                    self.fell(obtain, run).await
                } else {
                    self.pursue(has(&obtain.items, obtain.count).into(), run, Pursuit::default()).await
                }
            }
            Work::Give(give) => {
                if world.distance_to_player(&give.player).is_none() {
                    return blocked(TaskBlockReason::PlayerNotFound, give.player.clone(), "");
                }
                self.hand(&give.items, give.count, Recipient::Player(give.player.clone()), run).await
            }
            Work::Store(store) => {
                if store.into.is_some() {
                    return self.store_into(store, run).await;
                }
                // A chest close by, or one remembered from before: any will do, the ender ones too.
                if !world.chest_nearby() && self.deps.containers.containers(&world.whereabouts(None).dimension).is_empty() {
                    return blocked(TaskBlockReason::NoChest, "chest", "");
                }
                self.hand(&store.items, store.count, Recipient::Chest, run).await
            }
            Work::Come(come) => self.pursue(Atom::Near { to: Target::Player(come.player.clone()), within: ARRIVAL_DISTANCE }.into(), run, Pursuit::default()).await,
            Work::Travel(travel) => self.pursue(Atom::In { dimension: travel.dimension.clone() }.into(), run, Pursuit::about(travel.dimension.replace('_', " "))).await,
            Work::Goto(goto) => {
                let Some(target) = places.get(&goto.place) else { return blocked(TaskBlockReason::UnknownPlace, goto.place.clone(), "") };
                self.pursue(near(target, ARRIVAL_DISTANCE), run, Pursuit::about(goto.place.clone())).await
            }
            Work::Mark(mark) => {
                places.set(&mark.place, world.position(), Some(world.whereabouts(None)), Some(LandmarkSource::Player));
                Verdict::Done
            }
            Work::Reserve(reserve) => self.reserve(reserve),
            Work::Take(take) => self.take_from(take, run).await,
            Work::Locate(locate) => self.locate(locate, run).await,
            Work::Explore => self.pursue(Atom::Explored { key: self.entry(), hops: 1 }.into(), run, Pursuit::default()).await,
            Work::Search(search) => self.pursue(has(&search.items, search.count).into(), run, Pursuit { far: true, ..Pursuit::default() }).await,
            Work::Breed(breed) => self.breed(breed, run).await,
            Work::Herd(herd) => self.herd(herd, run).await,
            Work::Recover(recover) => {
                // One try: a place that killed the bot once is not worth insisting on.
                let verdict = self.pursue(near(recover.at, 2.0), run, Pursuit { subject: Some("your things".to_string()), patience: Some(1), ..Pursuit::default() }).await;
                // Standing there is enough: what lies on the ground is picked up by itself.
                if verdict == Verdict::Done {
                    self.pause(PICKUP_MS).await;
                }
                verdict
            }
            Work::Dig(dig) => self.dig(dig, run).await,
            Work::Build(build) => self.build(build, run).await,
            Work::Script(script) => self.script(script, run).await,
            Work::Fill(fill) => self.fill(fill.materials.as_deref(), run).await,
        }
    }

    /**
     * Feed grown animals two by two where they are kept (saved when the task starts, so that a
     * restart breeds the same herd): a goal of that many more young ones there, which only
     * breeding brings about; grown ones are led there first when there are not two.
     */
    async fn breed(&self, task: &BreedTask, run: &Run) -> Verdict {
        let (world, places) = (&self.deps.world, &self.deps.places);
        if !self.know.livestock.contains_key(&task.mob) {
            return blocked(TaskBlockReason::Unsupported, task.mob.clone(), "");
        }
        // Where the check of the turn found them (a pen), else around the bot, as far as that check looked.
        let kept = task.place.as_ref().and_then(|place| places.get(place));
        if let (Some(place), None) = (&task.place, kept) {
            return blocked(TaskBlockReason::UnknownPlace, place.clone(), "");
        }
        let within = if kept.is_some() { PEN_REACH as f64 } else { HERD_RANGE };
        let goal = match task.goal {
            Some(goal) => goal,
            None => {
                let at = kept.unwrap_or_else(|| world.position());
                let found = world.creatures(&task.mob, Some(at), within);
                if found.adults < 2 {
                    return blocked(TaskBlockReason::NoPair, task.mob.clone(), "");
                }
                // Young ones more than there are now: leading another grown one there is no breeding.
                let goal = BreedGoal { at, count: found.young + task.pairs.min(found.adults.div_euclid(2)) };
                self.settle(|work| {
                    if let Work::Breed(breed) = work {
                        breed.goal = Some(goal);
                    }
                });
                goal
            }
        };
        self.pursue(Atom::Creatures { mob: task.mob.clone(), at: goal.at, within, count: goal.count, of: Some(Age::Young) }.into(), run, Pursuit::about(task.mob.clone())).await
    }

    /** Animals of a kind standing at a named place: a goal, reached by leading grown ones there, or by breeding those already there. */
    async fn herd(&self, task: &HerdTask, run: &Run) -> Verdict {
        if !self.know.livestock.contains_key(&task.mob) {
            return blocked(TaskBlockReason::Unsupported, task.mob.clone(), "");
        }
        let Some(target) = self.deps.places.get(&task.place) else { return blocked(TaskBlockReason::UnknownPlace, task.place.clone(), "") };
        self.pursue(Atom::Creatures { mob: task.mob.clone(), at: target, within: HERD_ARRIVAL, count: task.count, of: None }.into(), run, Pursuit::about(task.mob.clone())).await
    }

    /**
     * Ask the seed where the nearest of a kind is. It gives where, never how high the ground is
     * there, so nothing is promised of a height: asked to go, the bot walks to the column, leg
     * after leg as the world loads in, and the spot becomes a place of its own ("nearest_village")
     * only once the bot stands on it and its height is known. Never under a name a player gave.
     */
    async fn locate(&self, task: &LocateTask, run: &Run) -> Verdict {
        let (world, places) = (&self.deps.world, &self.deps.places);
        let Some(seed) = &self.deps.seed else { return blocked(TaskBlockReason::Unsupported, task.what.clone(), "") };
        let dimension = world.whereabouts(None).dimension;
        let spot = seed.locate(&task.what, world.position().into(), LOCATE_RADIUS, Some(&dimension));
        let subject = task.what.replace('_', " ");
        let Some(spot) = spot else { return blocked(TaskBlockReason::NoneBySeed, subject, "") };
        self.emit(ExecutorEvent::Located { spot: spot.clone() });
        // Another dimension is told of, not walked to: the way there is through a portal.
        if !task.go || spot.dimension != dimension {
            return Verdict::Done;
        }
        let arrived = self.walk_to_column(spot.x, spot.z, &subject, run).await;
        if arrived != Verdict::Done {
            return arrived;
        }
        // What lies underground is entered from the column, at the height the player gave and only then: going down is digging
        // through rock, never done on a guess (the model sends "go" on a plain question), and the walk there is a task like any other.
        if let Some(depth) = task.y {
            let at = world.position();
            let inside = self.pursue(near(Position { x: at.x, y: depth, z: at.z }, ARRIVAL_DISTANCE), run, Pursuit::about(subject.clone())).await;
            if inside != Verdict::Done {
                return inside;
            }
        }
        places.set(&format!("nearest_{}", task.what), world.position(), Some(world.whereabouts(None)), Some(LandmarkSource::Pattern));
        Verdict::Done
    }

    /**
     * Before a far search spirals, head for where what it looks for lives (its habitat, a line of scarce.rs): a structure or a
     * biome of the seed when it is known, else a biome in the loaded chunks, which the game tells further than a block is seen.
     * `None` when there is nowhere to head for (already there, no habitat, nothing in the loaded land): the spiral goes on, and looks
     * again at the next hop. `Nowhere` when the seed itself found nothing: asking it costs seconds, and the answer does not change.
     */
    pub(super) async fn head_for_habitat(&self, kinds: &[String], subject: &str, run: &Run) -> Headed {
        let Some(habitat) = habitat_of(kinds) else { return Headed::None };
        let (seed, world) = (&self.deps.seed, &self.deps.world);
        let here = world.position();
        let around = world.whereabouts(None);
        let dimension = around.dimension;
        let no_words: &[String] = &[];
        if in_biome(around.biome.as_deref(), habitat.biomes.as_deref().unwrap_or(no_words)) {
            return Headed::None;
        }
        let mut found: Option<Found> = None;
        if let (Some(seed), Some(structure)) = (seed, &habitat.structure) {
            if let Some(spot) = seed.locate(structure, here.into(), LOCATE_RADIUS, Some(&dimension)).filter(|spot| spot.dimension == dimension) {
                found = Some(Found { what: spot.kind, x: spot.x, z: spot.z, source: HeadingSource::Seed });
            }
        }
        if let (None, Some(biomes)) = (&found, &habitat.biomes) {
            match seed {
                Some(seed) => {
                    if let Some(spot) = seed.biome(biomes, here.into(), BIOME_RADIUS, Some(&dimension)) {
                        found = Some(Found { what: spot.kind, x: spot.x, z: spot.z, source: HeadingSource::Seed });
                    }
                }
                None => {
                    if let Some(at) = world.biome_near(biomes) {
                        found = Some(Found { what: biomes.join(" or "), x: at.x, z: at.z, source: HeadingSource::Chunks });
                    }
                }
            }
        }
        let Some(found) = found else { return if seed.is_some() { Headed::Nowhere } else { Headed::None } };
        let (dx, dz) = ((found.x - here.x) as f64, (found.z - here.z) as f64);
        let away = js::round(js::hypot(&[dx, dz]));
        // Close enough to be walked to as part of the search itself: nothing to announce.
        if away <= HEADING_MIN {
            return Headed::None;
        }
        self.emit(ExecutorEvent::Heading { what: found.what.clone(), x: found.x, z: found.z, away: away as i64, way: compass(dx, dz).to_string(), source: found.source });
        let arrived = self.walk_to_column(found.x, found.z, subject, run).await;
        if arrived != Verdict::Done {
            return Headed::Ended(arrived);
        }
        // What only lives underground (slimes of a slime chunk): the way down is dug from the column, as `locate` does when told a height.
        if let Some(below) = habitat.below {
            if Some(&found.what) == habitat.structure.as_ref() && world.position().y > below {
                let at = world.position();
                let inside = self.pursue(near(Position { x: at.x, y: below, z: at.z }, ARRIVAL_DISTANCE), run, Pursuit::about(subject)).await;
                if inside != Verdict::Done {
                    return Headed::Ended(inside);
                }
            }
        }
        Headed::Went
    }

    /**
     * A long walk to a spot known by x and z: legs, each as far as the loaded world lets the
     * path-finder see. Given up when three legs in a row gain next to nothing.
     */
    async fn walk_to_column(&self, x: i64, z: i64, subject: &str, run: &Run) -> Verdict {
        let (world, skills) = (&self.deps.world, &self.deps.skills);
        let left_from = |here: Position| js::hypot(&[(x - here.x) as f64, (z - here.z) as f64]);
        let mut stalls = 0;
        for _leg in 0..MAX_LEGS {
            let left = left_from(world.position());
            if left <= ARRIVAL_DISTANCE + 2.0 {
                return Verdict::Done;
            }
            let Some(outcome) = self.gesture(run, skills.go_to_column(x, z, ARRIVAL_DISTANCE), false).await else { return Verdict::Cancelled };
            if let Some(code) = outcome.code {
                return blocked(code.into(), subject, outcome.log);
            }
            let gained = left - left_from(world.position());
            // A leg cut short by a reflex is not a leg that failed.
            stalls = if gained < MIN_LEG_GAIN && !outcome.interrupted { stalls + 1 } else { 0 };
            if stalls >= MAX_STALLS {
                return blocked(TaskBlockReason::Unreachable, subject, outcome.log);
            }
        }
        blocked(TaskBlockReason::Unreachable, subject, "")
    }

    /**
     * A chest the player pointed at: walk to it, open it, take what was asked out of it, or only
     * look. The bot may never have seen it: opening it tells the bot, and through the event, the
     * player, what it holds. The player asked in person, so no rule on chests is consulted.
     */
    async fn take_from(&self, task: &TakeTask, run: &Run) -> Verdict {
        let (world, places, skills, containers) = (&self.deps.world, &self.deps.places, &self.deps.skills, &self.deps.containers);
        let mut near_to: Option<Position> = None;
        let mut radius = CHEST_SEARCH;
        let mut subject = "chest".to_string();
        match task.place.as_deref() {
            Some("ender") => {
                // An ender chest in sight: the nearest of the containers around that is one.
                subject = "ender chest".to_string();
            }
            Some("player") => {
                near_to = task.player.as_ref().and_then(|player| world.player_position(player));
                if near_to.is_none() {
                    return blocked(TaskBlockReason::PlayerNotFound, task.player.clone().unwrap_or_else(|| "player".to_string()), "");
                }
                radius = (PLAYER_RADIUS * 2) as f64;
            }
            Some(place) => {
                near_to = places.get(place);
                if near_to.is_none() {
                    return blocked(TaskBlockReason::UnknownPlace, place, "");
                }
                radius = PLACE_RADIUS as f64;
                subject = place.to_string();
            }
            None => {}
        }
        // The chests there may lie out of the loaded world from here: go and see them first.
        if let Some(spot) = near_to {
            let arrival = self.pursue(near(spot, ARRIVAL_DISTANCE), run, Pursuit::about(subject.clone())).await;
            if arrival != Verdict::Done {
                return arrival;
            }
        }
        let ender = task.place.as_deref() == Some("ender");
        let Some(found) = world.containers_around(near_to, radius).into_iter().find(|container| !ender || container.block == "ender_chest") else { return blocked(TaskBlockReason::NoChest, subject, "") };

        let mut left = task.count.unwrap_or(EVERYTHING);
        let mut taken = 0;
        let wanted: Vec<Option<&str>> = match &task.items {
            Some(items) => items.iter().map(|item| Some(item.as_str())).collect(),
            None => vec![None],
        };
        for item in wanted {
            if item.is_some() && left <= 0 {
                break;
            }
            let held = |item: &str| world.inventory().get(item).copied().unwrap_or(0);
            let before = item.map_or(0, held);
            let Some(outcome) = self.gesture(run, skills.take(item, left, found.at, true), false).await else { return Verdict::Cancelled };
            if let Some(code) = outcome.code {
                return blocked(code.into(), item.unwrap_or(&subject), outcome.log);
            }
            if let Some(item) = item {
                let got = held(item) - before;
                taken += got;
                left -= got;
            }
        }
        // What it holds now, whatever was done: for the player to be told.
        let record = containers.containers(&world.whereabouts(Some(found.at)).dimension).into_iter().find(|known| known.at == found.at);
        self.emit(ExecutorEvent::ChestOpened { block: found.block.clone(), items: record.map(|record| record.items).unwrap_or_default() });
        if let Some(items) = &task.items {
            if taken == 0 {
                return blocked(TaskBlockReason::NotInChest, items.first().cloned().unwrap_or_else(|| "it".to_string()), "");
            }
        }
        Verdict::Done
    }

    /**
     * Say what may be taken out of chests: an item anywhere, the chests around a place, or the
     * chest at the player's side. Written at once, so that the rule holds before the next gesture.
     */
    fn reserve(&self, task: &ReserveTask) -> Verdict {
        let (world, places, containers) = (&self.deps.world, &self.deps.places, &self.deps.containers);
        let mut area: Option<AccessArea> = None;
        if let Some(place) = &task.place {
            let dimension = world.whereabouts(None).dimension;
            let by_player = place == "player";
            let at = if by_player { task.player.as_ref().and_then(|player| world.player_position(player)) } else { places.get(place) };
            let Some(at) = at else {
                return if by_player { blocked(TaskBlockReason::PlayerNotFound, task.player.clone().unwrap_or_else(|| "player".to_string()), "") } else { blocked(TaskBlockReason::UnknownPlace, place.clone(), "") };
            };
            area = Some(AccessArea { dimension, at, radius: if by_player { PLAYER_RADIUS } else { PLACE_RADIUS } });
        }
        containers.add_rule(AccessRule { item: task.item.clone(), area, allowed: task.allowed });
        Verdict::Done
    }

    /**
     * Store into a chosen chest, and no other: an ender chest the bot knows, the chest at the player's side, or the one nearest to a
     * place. The walk there, the finding of the chest and the deposit are done here rather than planned: what the player named is
     * the one chest that will do.
     */
    async fn store_into(&self, task: &StoreTask, run: &Run) -> Verdict {
        let (world, places, skills, containers) = (&self.deps.world, &self.deps.places, &self.deps.skills, &self.deps.containers);
        let into = task.into.as_deref();
        let at: Position;
        let subject: String;
        if into == Some("ender") {
            let here = world.position();
            let mut ender: Vec<_> = containers.containers(&world.whereabouts(None).dimension).into_iter().filter(|record| record.block == "ender_chest").collect();
            ender.sort_by(|a, b| dist(a.at, here).total_cmp(&dist(b.at, here)));
            let Some(ender) = ender.first() else { return blocked(TaskBlockReason::NoChest, "ender chest", "") };
            at = ender.at;
            subject = "ender chest".to_string();
        } else {
            let by_player = into == Some("player");
            let near_to = if by_player { task.player.as_ref().and_then(|player| world.player_position(player)) } else { places.get(into.unwrap_or("")) };
            let Some(near_to) = near_to else {
                return if by_player { blocked(TaskBlockReason::PlayerNotFound, task.player.clone().unwrap_or_else(|| "player".to_string()), "") } else { blocked(TaskBlockReason::UnknownPlace, into.unwrap_or("place"), "") };
            };
            subject = into.unwrap_or("chest").to_string();
            let arrival = self.pursue(near(near_to, ARRIVAL_DISTANCE), run, Pursuit::about(subject.clone())).await;
            if arrival != Verdict::Done {
                return arrival;
            }
            let Some(chest) = world.containers_around(Some(near_to), if by_player { (PLAYER_RADIUS * 2) as f64 } else { PLACE_RADIUS as f64 }).into_iter().next() else { return blocked(TaskBlockReason::NoChest, subject, "") };
            at = chest.at;
        }
        let inventory = world.inventory();
        let names: Vec<String> = match &task.items {
            ItemSelection::All => inventory.keys().cloned().collect(),
            ItemSelection::Items(items) => items.clone(),
        };
        let mut remaining = task.count.unwrap_or(i64::MAX);
        let mut stored = 0;
        for item in &names {
            let kept = if task.items.is_all() && is_seed(item) { SEED_RESERVE } else { 0 };
            let amount = (inventory.get(item).copied().unwrap_or(0) - kept).min(remaining);
            if amount <= 0 {
                continue;
            }
            let held = || world.inventory().get(item).copied().unwrap_or(0);
            let before = held();
            let Some(outcome) = self.gesture(run, skills.store(item, amount, Some(at), true), false).await else { return Verdict::Cancelled };
            if let Some(code) = outcome.code {
                return blocked(code.into(), subject, outcome.log);
            }
            let put = before - held();
            stored += put;
            remaining -= put;
        }
        if stored == 0 {
            return blocked(TaskBlockReason::NothingToGive, nothing_named(&task.items), "");
        }
        Verdict::Done
    }

    /** Give or store what is carried: one counter per kind of item, so that what was really handed over is known. */
    async fn hand(&self, items: &ItemSelection, limit: Option<i64>, to: Recipient, run: &Run) -> Verdict {
        let inventory = self.deps.world.inventory();
        let names: Vec<String> = match items {
            ItemSelection::All => inventory.keys().cloned().collect(),
            ItemSelection::Items(items) => items.clone(),
        };
        let mut remaining = limit.unwrap_or(i64::MAX);
        let mut parts: Vec<Condition> = Vec::new();
        for item in names {
            // Handing over "everything" keeps back what the next field is sown with.
            let kept = if items.is_all() && is_seed(&item) { SEED_RESERVE } else { 0 };
            let take = (inventory.get(&item).copied().unwrap_or(0) - kept).min(remaining);
            if take <= 0 {
                continue;
            }
            parts.push(Atom::Delivered { key: self.entry(), to: to.clone(), item, count: take }.into());
            remaining -= take;
        }
        if parts.is_empty() {
            return blocked(TaskBlockReason::NothingToGive, nothing_named(items), "");
        }
        self.pursue(all(parts), run, Pursuit::default()).await
    }

    async fn dig(&self, task: &DigTask, run: &Run) -> Verdict {
        let world = &self.deps.world;
        // The site is fixed when the task starts, and saved: a restarted process digs the same room.
        let site = match task.site {
            Some(site) => site,
            None => {
                let arrival = self.go_to_location(&task.r#where, run).await;
                if arrival != Verdict::Done {
                    return arrival;
                }
                let site = Site { origin: world.position(), facing: task.direction.unwrap_or_else(|| world.facing()) };
                // Looked at again from where the bot actually stands: a room in the open air is not dug, nor reported dug.
                if let Some(open) = under_ground(&task.room, &site, covers_of(&**world)) {
                    return blocked(TaskBlockReason::OpenGround, "room", open_ground_problem(&task.room, &open));
                }
                self.settle(|work| {
                    if let Work::Dig(dig) = work {
                        dig.site = Some(site);
                    }
                });
                // Remember which blocks were rock: lighting and filling the room later rely on it.
                let planned = room_cells(&task.room, &site);
                let solid: Vec<Position> = planned.stairs.iter().chain(planned.room.iter()).copied().filter(|position| world.solid_count(&[*position]) == 1).collect();
                self.deps.rooms.save(RoomRecord { room: task.room, site, dug: solid });
                site
            }
        };
        let cells = room_cells(&task.room, &site);
        let open = [AIR.to_string()];
        let goal = all(cells.stairs.iter().chain(cells.room.iter()).map(|position| Condition::Atom(cell(*position, &open))).collect());
        self.pursue(goal, run, Pursuit { work: Some(CellWork::Digging), subject: Some("room".to_string()), ..Pursuit::default() }).await
    }

    /**
     * Gestures written out in a pattern. The condition around them is what keeps this safe to
     * resume: already true, nothing is played; cut short or failed, it is played again from the
     * top, a few times at most.
     */
    async fn script(&self, task: &ScriptTask, run: &Run) -> Verdict {
        let (places, skills) = (&self.deps.places, &self.deps.skills);
        let holds_now = |goal: &Condition| holds(goal, &self.perceive(std::slice::from_ref(goal), true), &self.know);
        let met: Box<dyn Fn() -> bool + '_> = match &task.ensures {
            ScriptGoal::Has { items, count } => {
                let goal: Condition = has(items, *count).into();
                Box::new(move || holds_now(&goal))
            }
            ScriptGoal::Block { place, blocks } => {
                let Some(at) = places.get(place) else { return blocked(TaskBlockReason::UnknownPlace, place.clone(), "") };
                let goal: Condition = cell(at, blocks).into();
                Box::new(move || holds_now(&goal))
            }
            ScriptGoal::Creatures { mob, place, within, count } => {
                let Some(at) = places.get(place) else { return blocked(TaskBlockReason::UnknownPlace, place.clone(), "") };
                // Creatures are counted where they stand: the planner knows nothing of them.
                Box::new(move || {
                    let found = self.deps.world.creatures(mob, Some(at), *within as f64);
                    found.adults + found.young >= *count
                })
            }
        };
        let mut detail = String::new();
        for _attempt in 0..MAX_STEP_FAILURES {
            if met() {
                return Verdict::Done;
            }
            for line in &task.bricks {
                let mut words: Vec<String> = Vec::new();
                // `line.trim().split(/\s+/)`: one empty word for an empty line.
                let trimmed = js::trim(line);
                let split: Vec<&str> = if trimmed.is_empty() { vec![""] } else { trimmed.split(js::is_space).filter(|word| !word.is_empty()).collect() };
                for word in split {
                    match word.strip_prefix('@').and_then(|place| places.get(place)) {
                        Some(at) => words.extend([at.x.to_string(), at.y.to_string(), at.z.to_string()]),
                        None => words.push(word.to_string()),
                    }
                }
                let Some(outcome) = self.gesture(run, skills.brick(&words), false).await else { return Verdict::Cancelled };
                self.pause(STEP_PAUSE_MS).await;
                if outcome.interrupted {
                    break;
                }
                if BRICK_FAILED.is_match(&outcome.log) {
                    detail = format!("{line}: {}", outcome.log);
                    break;
                }
            }
            self.pause(SETTLE_MS).await;
        }
        if met() {
            Verdict::Done
        } else {
            blocked(TaskBlockReason::StepFailed, task.label.clone(), detail)
        }
    }

    /** Put back what was dug out of the last room, from its far end towards the way out. */
    pub(super) async fn fill(&self, materials: Option<&[String]>, run: &Run) -> Verdict {
        let (data, world, rooms) = (&self.deps.data, &self.deps.world, &self.deps.rooms);
        let Some(record) = rooms.last() else { return blocked(TaskBlockReason::NoRoom, "room", "") };
        // Only what is still open: a cell that already holds something is left as it is.
        let cells: Vec<Position> = fill_columns(&record.room, &record.site, &record.dug).into_iter().flat_map(|column| column.cells).filter(|position| world.solid_count(&[*position]) == 0).collect();
        let open = cells.len() as i64;
        let inventory = world.inventory();
        // Asked for a material: what is missing gets fetched. Otherwise use what the digging left in the bags.
        let usable: Vec<String> = match materials {
            Some(materials) => materials.to_vec(),
            None => inventory.keys().filter(|item| is_filler(item) && data.is_block(item)).cloned().collect(),
        };
        let carried: i64 = usable.iter().map(|item| inventory.get(item).copied().unwrap_or(0)).sum();
        if materials.is_none() && carried < open {
            return blocked(TaskBlockReason::MissingBlocks, (open - carried).to_string(), "");
        }
        let goal = all(cells.iter().map(|position| Condition::Atom(cell(*position, &usable))).collect());
        self.pursue(goal, run, Pursuit { work: Some(CellWork::Filling), subject: Some("room".to_string()), ..Pursuit::default() }).await
    }

    /** The exact spot a location names, `None` when it cannot be found. */
    pub(super) fn spot_of(&self, r#where: &BuildLocation) -> Option<Position> {
        let (world, places) = (&self.deps.world, &self.deps.places);
        match r#where {
            BuildLocation::Here | BuildLocation::Room => Some(world.position()),
            BuildLocation::Player { player } => world.player_position(player),
            BuildLocation::Place { place } => places.get(place),
            BuildLocation::Block { blocks } => world.nearest_block(blocks),
        }
    }

    /** Walk to where something is to be dug or built. The spot is looked up now, not when the task was queued. */
    pub(super) async fn go_to_location(&self, r#where: &DigLocation, run: &Run) -> Verdict {
        let (world, places) = (&self.deps.world, &self.deps.places);
        let (subject, target) = match r#where {
            DigLocation::Here => return Verdict::Done,
            DigLocation::Player { player } => match world.player_position(player) {
                Some(target) => (player.clone(), target),
                None => return blocked(TaskBlockReason::PlayerNotFound, player.clone(), ""),
            },
            DigLocation::Place { place } => match places.get(place) {
                Some(target) => (place.clone(), target),
                None => return blocked(TaskBlockReason::UnknownPlace, place.clone(), ""),
            },
            DigLocation::Block { blocks } => {
                let subject = blocks.first().cloned().unwrap_or_else(|| "block".to_string());
                match world.nearest_block(blocks) {
                    Some(target) => (subject, target),
                    None => return blocked(TaskBlockReason::NotFound, subject, ""),
                }
            }
        };
        // A named place is a spot to stand on, not a neighbourhood: "inside" must not end up on the roof.
        let within = if matches!(r#where, DigLocation::Place { .. }) { 1.0 } else { ARRIVAL_DISTANCE };
        self.pursue(near(target, within), run, Pursuit::about(subject)).await
    }
}

/** What the next field is sown with: kept back when "everything" is handed over. */
fn is_seed(item: &str) -> bool {
    CROPS.iter().any(|crop| crop.plot.is_some() && crop.seed == item)
}

/** What a report says was not there to hand over. */
fn nothing_named(items: &ItemSelection) -> String {
    match items {
        ItemSelection::All => "inventory".to_string(),
        ItemSelection::Items(items) => items.first().cloned().unwrap_or_default(),
    }
}
