// Reading the game into a state. Only what the conditions at hand can ask about is looked
// up: the cells they name, and the kinds of blocks and animals their items can come from.
use std::rc::Rc;

use indexmap::{IndexMap, IndexSet};
use vocab::crops::{crop_seen_as, kind_of, Stage};
use vocab::{ContainerRef, Containers, WorldView};

use crate::knowledge::{index_of, sturdy_tools};
use crate::model::{atoms, dist, herd_key, key, neighbours, Atom, Condition, Herd, Knowledge, PlayerSight, Pos, Recipient, State, Stock, Target, Threat, UsedOn, AIR};

const THREAT_RANGE: f64 = 16.0;
/** How far around the bot animals to lead are counted. */
const ANIMAL_RANGE: f64 = 48.0;
const SHORING_DEPTH: i64 = 6;
const STATIONS: [&str; 2] = ["crafting_table", "furnace"];
/** Containers further than this are not counted on: a walk that long is not worth a stack of logs. */
const CONTAINER_RANGE: f64 = 512.0;
/** How many containers the planner is shown to store into. */
const DEPOTS: usize = 3;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Relevant {
    pub blocks: Vec<String>,
    pub mobs: Vec<String>,
    /** Every item the goals may end up needing, ingredients all the way down: what a chest is worth looking into for. */
    pub items: Vec<String>,
}

/** Every kind of block and animal the planner may look for to get these items: what they are made of, all the way down. */
pub fn relevant_kinds(conditions: &[Condition], know: &Knowledge) -> Rc<Relevant> {
    let index = index_of(know);
    let mut start: Vec<String> = Vec::new();
    let mut digs = false;
    let every: Vec<&Atom> = conditions.iter().flat_map(atoms).collect();
    for atom in &every {
        match atom {
            Atom::Has { items, .. } => start.extend(items.iter().cloned()),
            Atom::Delivered { item, .. } => start.push(item.clone()),
            Atom::Block { blocks, .. } => {
                start.extend(blocks.iter().filter(|block| *block != AIR).cloned());
                digs = digs || blocks.iter().any(|block| block == AIR);
            }
            Atom::Creatures { mob, .. } => start.extend(know.livestock.get(mob).into_iter().flatten().cloned()),
            _ => {}
        }
    }
    // The animals themselves, to lead or to breed.
    let herded: Vec<String> = every.iter().filter_map(|atom| if let Atom::Creatures { mob, .. } = atom { Some(mob.clone()) } else { None }).collect();
    // What digging rock asks for.
    if digs {
        start.extend(sturdy_tools(index.tools.get("stone").map_or(&[][..], Vec::as_slice)));
    }

    let mut named: Vec<String> = start.iter().cloned().chain(herded.iter().map(|mob| format!("mob:{mob}"))).collect::<IndexSet<String>>().into_iter().collect();
    named.sort();
    let cache_key = named.join("|");
    if let Some(cached) = know.memo.relevant.borrow().get(&cache_key) {
        return cached.clone();
    }

    let mut blocks: IndexSet<String> = IndexSet::new();
    let mut mobs: IndexSet<String> = herded.into_iter().collect();
    let mut seen: IndexSet<String> = IndexSet::new();
    let mut queue = start;
    while let Some(item) = queue.pop() {
        if seen.contains(&item) {
            continue;
        }
        seen.insert(item.clone());
        for recipe in index.recipes.get(&item).into_iter().flatten() {
            queue.extend(know.recipes[*recipe].ingredients.keys().cloned());
            if know.recipes[*recipe].table {
                queue.push("crafting_table".to_string());
            }
        }
        for drop in index.drops.get(&item).into_iter().flatten() {
            blocks.insert(drop.block.clone());
            // What grows is also looked at while it is not ready: nobody goes looking elsewhere for what is growing right here.
            if let Some(crop) = crop_seen_as(&drop.block) {
                blocks.insert(kind_of(crop, Stage::Growing));
            }
            queue.extend(drop.tools.iter().cloned());
        }
        for mob in index.hunted.get(&item).into_iter().flatten() {
            mobs.insert(mob.clone());
            queue.extend(know.weapons.keys().cloned());
        }
        // What an item used on a block makes (farmland from earth, water from a bucket, obsidian
        // from lava): the item, and the blocks it is used on, both to be found and to be carried.
        for entry in &know.uses {
            let makes = entry.change.as_ref().is_some_and(|change| change.into.contains(&item)) || entry.gives.get(&item).copied().unwrap_or(0) > 0 || entry.reveals.as_ref() == Some(&item);
            if !makes {
                continue;
            }
            queue.extend(entry.tools.iter().cloned());
            let UsedOn::Blocks(on) = &entry.on else { continue };
            for block in on {
                blocks.insert(block.clone());
            }
            queue.extend(on.iter().cloned());
        }
        // What an item used on a creature gives (milk from a cow, an emerald from a villager): the creature is looked at, the item carried.
        for entry in &know.entity_uses {
            if entry.gives.get(&item).copied().unwrap_or(0) == 0 {
                continue;
            }
            mobs.insert(entry.on.clone());
            queue.extend(entry.tools.iter().cloned());
        }
        // A crop is put down as its seed: the grass the seeds come from is worth looking at.
        if let Some(seed) = know.placed_with.get(&item).filter(|seed| !seed.is_empty()) {
            queue.push(seed.clone());
        }
        // Whoever goes down for ore takes meals along.
        if index.drops.get(&item).is_some_and(|drops| drops.iter().any(|drop| know.underground.contains_key(&drop.block) && drop.block != "stone")) {
            queue.extend(know.foods.keys().cloned());
        }
        if let Some(inputs) = know.smelting.get(&item) {
            queue.extend(inputs.iter().cloned());
            queue.push("furnace".to_string());
            queue.extend(know.fuels.keys().cloned());
        }
    }
    let relevant = Rc::new(Relevant { blocks: blocks.into_iter().collect(), mobs: mobs.into_iter().collect(), items: seen.into_iter().collect() });
    know.memo.relevant.borrow_mut().insert(cache_key, relevant.clone());
    relevant
}

/** The portals the bot remembers in a dimension, given its name. */
pub type Remembered<'a> = dyn Fn(&str) -> Vec<Pos> + 'a;

/** What a perception reads from. Only the world and the knowledge have to be given: `PerceptionDeps::new`, then the fields that matter. */
pub struct PerceptionDeps<'a> {
    pub world: &'a dyn WorldView,
    pub know: &'a Knowledge,
    pub ledger: Option<&'a IndexMap<String, i64>>,
    /** Stations the bot put down and has not taken back. */
    pub placed: &'a [String],
    /** True when putting a station down by hand failed here: the crafting gestures then do it from the bags. */
    pub stations_from_bags: bool,
    /** A long search was agreed to. */
    pub far: bool,
    /** The containers the bot knows, and what it may take from them. */
    pub containers: Option<&'a dyn Containers>,
    /** The portals remembered in a world (see Places::known). */
    pub portals: Option<&'a Remembered<'a>>,
    /**
     * False to leave out what is seen around (blocks and animals to gather, stations): looking
     * for them is most of the cost of a perception, and a plan worked out of the bags alone does
     * not need it.
     */
    pub sight: bool,
}

impl<'a> PerceptionDeps<'a> {
    /** What the TypeScript gets when every optional field is left out: an empty ledger, nothing placed, sight. */
    pub fn new(world: &'a dyn WorldView, know: &'a Knowledge) -> Self {
        PerceptionDeps { world, know, ledger: None, placed: &[], stations_from_bags: false, far: false, containers: None, portals: None, sight: true }
    }
}

/** What a cell out of the loaded world is taken for. */
const UNSEEN: &str = "stone";

/** What the planner works from, for the conditions at hand. */
pub fn perceive(conditions: &[Condition], deps: &PerceptionDeps) -> State {
    let (world, know) = (deps.world, deps.know);
    let at = world.position();
    let all: Vec<&Atom> = conditions.iter().flat_map(atoms).collect();
    // What is worn is owned too: armor put on as soon as it is made must not be made again.
    let mut inventory: IndexMap<String, i64> = world.inventory();
    for (item, n) in world.worn() {
        *inventory.entry(item).or_insert(0) += n;
    }

    let mut cells: IndexMap<String, String> = IndexMap::new();
    // A cell is what its goal names if it holds that, else rock or nothing: grass and water count as nothing.
    let look = |cells: &mut IndexMap<String, String>, p: Pos, wanted: &[String]| {
        // Out of the loaded world (a site far off, just after a restart): taken for rock. Air
        // would promise nothing to rest on and refuse a build that only needs the bot to get there;
        // rock costs at worst a dig that the next look, from close by, takes off the plan.
        let Some(name) = world.block_at(p) else {
            cells.insert(key(p), UNSEEN.to_string());
            return;
        };
        let torch = wanted.iter().find(|block| block.contains("torch") && name.contains("torch"));
        let held = match torch {
            Some(torch) => torch.clone(),
            None if wanted.contains(&name) => name,
            None if world.solid_count(&[p]) == 0 => AIR.to_string(),
            None => name,
        };
        cells.insert(key(p), held);
    };
    // A torch is put down where the bot stands: what it would rest on is the floor under its feet.
    if all.iter().any(|atom| matches!(atom, Atom::Lit { .. })) {
        look(&mut cells, at, &["torch".to_string()]);
        look(&mut cells, Pos { y: at.y - 1, ..at }, &[]);
    }
    let mut bright: IndexMap<String, bool> = IndexMap::new();
    for atom in &all {
        let Atom::Block { at: cell, blocks } = atom else { continue };
        let cell = *cell;
        look(&mut cells, cell, blocks);
        // What only holds out of the light: how bright its cell is, and what it would stand on.
        let shade = blocks.iter().find_map(|block| know.dim.get(block));
        if let Some(shade) = shade {
            if world.light_at(cell).unwrap_or(0) >= shade.below && !shade.unless.contains(&world.block_at(Pos { y: cell.y - 1, ..cell }).unwrap_or_default()) {
                bright.insert(key(cell), true);
            }
        }
        if blocks.iter().any(|block| Some(block) == cells.get(&key(cell))) {
            continue;
        }
        // What a block to place could rest against.
        if !blocks.iter().any(|block| block == AIR) {
            for p in neighbours(cell) {
                if !cells.contains_key(&key(p)) {
                    look(&mut cells, p, &[]);
                }
            }
            // Over a drop: how far down the ground is, in case the block has to be shored up from it.
            let mut depth = 1;
            while depth <= SHORING_DEPTH && cells.get(&key(Pos { y: cell.y - depth, ..cell })).is_some_and(|block| block == AIR) {
                let below = Pos { y: cell.y - depth - 1, ..cell };
                if !cells.contains_key(&key(below)) {
                    look(&mut cells, below, &[]);
                }
                depth += 1;
            }
        }
    }
    // Around the bot: where it could step out of a cell it must fill (level with it, or a step
    // up out of a hole), or put a crafting table down, and what it would stand on there.
    if all.iter().any(|atom| matches!(atom, Atom::Block { blocks, .. } if !blocks.iter().any(|block| block == AIR))) {
        for (dx, dz) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            for dy in [-1, 0, 1, 2] {
                let p = Pos { x: at.x + dx, y: at.y + dy, z: at.z + dz };
                if !cells.contains_key(&key(p)) {
                    look(&mut cells, p, &[]);
                }
            }
        }
    }

    let mut visible: IndexMap<String, f64> = IndexMap::new();
    let sight = deps.sight;
    let kinds = relevant_kinds(conditions, know);
    let (relevant_blocks, relevant_mobs): (&[String], &[String]) = if sight { (&kinds.blocks, &kinds.mobs) } else { (&[], &[]) };
    let surroundings = world.surroundings();
    if !relevant_blocks.is_empty() || !relevant_mobs.is_empty() {
        surroundings.nearby_blocks.scan(relevant_blocks);
        for block in relevant_blocks {
            if surroundings.nearby_blocks.has(block) {
                visible.insert(block.clone(), surroundings.nearby_blocks.distance(block).unwrap_or(0.0));
            }
        }
        for mob in relevant_mobs {
            if surroundings.nearby_mobs.has(mob) {
                visible.insert(mob.clone(), 0.0);
            }
        }
    }
    let stations: Vec<String> = if sight && all.iter().any(|atom| needs_station(atom)) {
        STATIONS.iter().filter(|station| surroundings.stations.has(station) || (deps.stations_from_bags && inventory.get(**station).copied().unwrap_or(0) > 0)).map(|station| station.to_string()).collect()
    } else {
        Vec::new()
    };

    let mut players: IndexMap<String, PlayerSight> = IndexMap::new();
    for atom in &all {
        let name = match atom {
            Atom::Near { to: Target::Player(player), .. } => player,
            Atom::Delivered { to: Recipient::Player(player), .. } => player,
            _ => continue,
        };
        if players.contains_key(name) {
            continue;
        }
        if let Some(distance) = world.distance_to_player(name) {
            players.insert(name.clone(), PlayerSight { at: world.player_position(name), distance });
        }
    }

    let mut wanted: IndexMap<String, Vec<String>> = IndexMap::new();
    for atom in &all {
        if let Atom::Block { at, blocks } = atom {
            wanted.insert(key(*at), blocks.clone());
        }
    }

    // The containers known by heart: what may be taken from them for the goals, and where to store into.
    let mut stocks: Vec<Stock> = Vec::new();
    let mut depots: Vec<Pos> = Vec::new();
    if let Some(containers) = deps.containers {
        let dimension = world.whereabouts(None).dimension;
        let known: Vec<_> = containers.containers(&dimension).into_iter().filter(|record| dist(record.at, at) <= CONTAINER_RANGE).collect();
        if all.iter().any(|atom| matches!(atom, Atom::Has { .. })) {
            for record in &known {
                let mut items: IndexMap<String, i64> = IndexMap::new();
                let container = ContainerRef { block: record.block.clone(), at: record.at, dimension: record.dimension.clone() };
                for item in &kinds.items {
                    let there = record.items.get(item).copied().unwrap_or(0);
                    if there > 0 && containers.may_take(&container, item) {
                        items.insert(item.clone(), there);
                    }
                }
                if !items.is_empty() {
                    stocks.push(Stock { at: record.at, items });
                }
            }
        }
        if all.iter().any(|atom| matches!(atom, Atom::Delivered { to: Recipient::Chest, .. })) {
            // The nearest known ones: an ender chest too, which holds the same wherever it stands.
            let mut nearest: Vec<Pos> = known.iter().map(|record| record.at).collect();
            nearest.sort_by(|a, b| dist(*a, at).total_cmp(&dist(*b, at)));
            depots.extend(nearest.into_iter().take(DEPOTS));
        }
    }

    // Another world is reached through a portal: the one in sight, else those remembered.
    let dimension = world.whereabouts(None).dimension;
    let mut portals: Vec<Pos> = Vec::new();
    if all.iter().any(|atom| matches!(atom, Atom::In { .. })) {
        let seen = if sight { world.nearest_block(&["nether_portal".to_string()]) } else { None };
        if let Some(seen) = seen {
            portals.push(seen);
        }
        let mut remembered: Vec<Pos> = deps.portals.map(|portals| portals(&dimension)).unwrap_or_default();
        remembered.sort_by(|a, b| dist(*a, at).total_cmp(&dist(*b, at)));
        for known in remembered {
            if !portals.iter().any(|p| dist(*p, known) <= 4.0) {
                portals.push(known);
            }
        }
    }

    let vitals = world.vitals();
    let stores = all.iter().any(|atom| matches!(atom, Atom::Delivered { to: Recipient::Chest, .. }));
    let mut animals: IndexMap<String, i64> = IndexMap::new();
    let mut herds: IndexMap<String, Herd> = IndexMap::new();
    for atom in &all {
        if let Atom::Creatures { mob, at: spot, within, .. } = atom {
            animals.insert(mob.clone(), world.creatures(mob, None, ANIMAL_RANGE).adults);
            herds.insert(herd_key(mob, *spot), world.creatures(mob, Some(*spot), *within));
        }
    }
    State {
        dimension,
        portals,
        at,
        wanted,
        health: vitals.health,
        food: vitals.food,
        air: vitals.air,
        light: world.light(),
        bright,
        inventory,
        cells,
        visible,
        placed: deps.placed.iter().filter(|block| stations.contains(block)).cloned().collect(),
        stations,
        threats: world.threats(THREAT_RANGE).into_iter().map(|threat| Threat { id: threat.id, kind: threat.kind, at: threat.position }).collect(),
        players,
        chest: stores && world.chest_nearby(),
        stocks,
        depots,
        ledger: deps.ledger.cloned().unwrap_or_default(),
        last_resort: false,
        assumed: Vec::new(),
        far: deps.far,
        animals,
        herds,
    }
}

/** Conditions that may lead to crafting or smelting, hence to asking whether a station is close. */
fn needs_station(atom: &Atom) -> bool {
    matches!(atom, Atom::Has { .. } | Atom::Block { .. } | Atom::Delivered { .. })
}

#[cfg(all(test, feature = "fake"))]
mod tests {
    use super::*;
    use crate::fake_game::data;
    use crate::knowledge::knowledge_of;

    // The two tests of `farming.test.ts` that ask the perception alone.
    #[test]
    fn sowing_a_field_the_grass_its_seeds_come_from_is_looked_at() {
        let relevant = relevant_kinds(&[Atom::Block { at: Pos { x: 0, y: 64, z: 0 }, blocks: vec!["wheat".to_string()] }.into()], &knowledge_of(data()));
        assert!(relevant.blocks.contains(&"short_grass".to_string()), "{}", relevant.blocks.join(", "));
    }

    #[test]
    fn tilling_earth_that_is_not_there_the_earth_it_is_made_from_is_looked_at_and_the_water_of_the_field_too() {
        let at = Pos { x: 0, y: 63, z: 0 };
        let relevant = relevant_kinds(&[Atom::Block { at, blocks: vec!["farmland".to_string()] }.into(), Atom::Block { at: Pos { x: 1, ..at }, blocks: vec!["water".to_string()] }.into()], &knowledge_of(data()));
        for block in ["grass_block", "dirt", "water"] {
            assert!(relevant.blocks.contains(&block.to_string()), "{block} missing from {}", relevant.blocks.join(", "));
        }
    }
}
