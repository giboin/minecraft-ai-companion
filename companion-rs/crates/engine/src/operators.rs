// One operator per kind of action. An operator knows four things about its actions:
// which ones would help with an unmet condition, what each needs before it can run,
// what it costs, and what it is expected to change. The planner knows nothing else.
// Giving the bot a new capability means adding an operator here.
use indexmap::{IndexMap, IndexSet};
use vocab::crops::{crop_seen_as, kind_of, Stage};
use vocab::js;
use vocab::scarce::{scarce_kind, why_beyond};

use crate::knowledge::{index_of, sturdy_tools};
use crate::model::{
    cell_at, count, dist, has, held, herd_count, herd_key, hunger_target, key, neighbours, threats_within, Action, Age, Atom, ChangedCell, Condition, Herd, Knowledge, LastsNear, Op, Pos, Recipient, State, Target, UsedOn, AIR,
};

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Needs {
    /** Must hold when the action starts; left untouched by it. */
    pub requires: Vec<Condition>,
    /** Items the action uses up. */
    pub consumes: IndexMap<String, i64>,
}

/**
 * What a kind of action is to the planner. In TypeScript an operator is typed by its kind of
 * action; here each one is handed an `Action` and reads its own variant, which `operator_of`
 * guarantees it is.
 */
pub trait Operator {
    /** Actions of this kind that would bring the unmet condition closer. */
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action>;
    fn needs(&self, action: &Action, s: &State, know: &Knowledge) -> Needs;
    /** Relative effort and risk, used to choose between ways of reaching the same thing. */
    fn cost(&self, action: &Action, s: &State, know: &Knowledge) -> f64;
    /** Expected effect, applied to a simulated state while planning. */
    fn apply(&self, action: &Action, s: &mut State, know: &Knowledge);
    /** Two actions done as one (mine 1 log + mine 2 logs), `None` when they cannot be. */
    fn merge(&self, _a: &Action, _b: &Action) -> Option<Action> {
        None
    }
}

/**
 * Is this kind of thing looked for by walking around? What is scarce is not, unless a long
 * search was agreed to, and never when it lies where the bot cannot go. What grows is not
 * either: it is harvested where it was sown, when it is ripe; only what also grows wild is, and
 * not while some of it is growing right here: then there is nothing to do but let it grow.
 */
fn sought_on_foot(kind: &str, s: &State) -> bool {
    if let Some(rare) = scarce_kind(kind) {
        return s.far && why_beyond(rare, &s.dimension).is_none();
    }
    match crop_seen_as(kind) {
        None => true,
        Some(crop) => crop.wild && !s.visible.contains_key(&kind_of(crop, Stage::Growing)),
    }
}

/** Mobs to keep away from rather than fight. */
const AVOIDED: &[&str] = &["creeper"];
const FIGHT_RANGE: f64 = 8.0;
const TORCHES_FOR_A_GALLERY: i64 = 4;
const FILLERS: &[&str] = &["dirt", "cobblestone"];
/** Blocks that only exist where someone left them, or in another dimension. */
pub const LEFT_BY_SOMEONE: &[&str] = &["cobblestone", "cobbled_deepslate", "blackstone", "obsidian"];
/** Of those, what lies about naturally in another world: blackstone is the ground of the basalt deltas, and of the bastions. */
const NATIVE_TO: &[(&str, &str)] = &[("blackstone", "the_nether")];
fn left_by_someone(kind: &str, s: &State) -> bool {
    LEFT_BY_SOMEONE.contains(&kind) && !NATIVE_TO.iter().any(|(block, world)| *block == kind && *world == s.dimension)
}
pub const STATIONS: &[&str] = &["crafting_table", "furnace"];
const PROVISIONS: i64 = 3;
const SPARE_STICKS: i64 = 2;
const LOGS_PER_TRIP: i64 = 4;
/** What sowing a tree back is worth, in the cost of taking it: a walk of some twelve blocks. */
const SOWN_BACK: f64 = 0.75;
/** `/^(?!stripped_).*_(log|stem)$/`. */
fn is_log(block: &str) -> bool {
    !block.starts_with("stripped_") && (block.ends_with("_log") || block.ends_with("_stem"))
}

/**
 * What work with a tool asks for: the tool, and the makings of the next one. Tools wear out,
 * often deep down where there is no wood: with two sticks and a crafting table in the bags
 * (rock for the head is all around) a broken pickaxe is replaced on the spot, and the bot
 * goes back up for wood while it still has one to dig its way out. Only for a tool whose head
 * is that rock: sticks do not make an iron pickaxe deep down, and a trip up for wood with the
 * diamonds in sight is a trip for nothing.
 */
fn tool_kit(s: &State, tools: &[String], know: &Knowledge) -> Vec<Condition> {
    if tools.is_empty() {
        return Vec::new();
    }
    let mut kit: Vec<Condition> = if held(s, tools) == 0 { vec![has(tools, 1).into()] } else { Vec::new() };
    if tools.iter().any(|tool| remade_from_rock(tool, know)) {
        kit.push(has(&["stick"], SPARE_STICKS).into());
        kit.push(has(&["crafting_table"], 1).into());
    }
    kit
}

/** The rock dug through on the way down: what a new tool head can be made of anywhere underground. */
const ROCK: &[&str] = &["stone", "deepslate"];

/** True when a recipe of the tool asks for nothing but sticks and what the rock gives. */
fn remade_from_rock(tool: &str, know: &Knowledge) -> bool {
    if let Some(answer) = know.memo.rock_made.borrow().get(tool) {
        return *answer;
    }
    let index = index_of(know);
    let from_rock = |item: &str| index.drops.get(item).is_some_and(|drops| drops.iter().any(|drop| ROCK.contains(&drop.block.as_str())));
    let answer = index.recipes.get(tool).is_some_and(|recipes| recipes.iter().any(|i| know.recipes[*i].ingredients.keys().all(|item| item == "stick" || from_rock(item))));
    know.memo.rock_made.borrow_mut().insert(tool.to_string(), answer);
    answer
}

fn add(s: &mut State, item: &str, n: i64) {
    let total = count(s, item) + n;
    if total == 0 {
        s.inventory.shift_remove(item);
    } else {
        s.inventory.insert(item.to_string(), total);
    }
}
fn bump(s: &mut State, entry: &str, n: i64) {
    *s.ledger.entry(entry.to_string()).or_insert(0) += n;
}
fn round(x: f64, y: f64, z: f64) -> Pos {
    Pos { x: js::round(x) as i64, y: js::round(y) as i64, z: js::round(z) as i64 }
}
/** How many more of the items a `has` asks for than are held; 0 for any other condition. */
fn missing(need: &Atom, s: &State) -> i64 {
    match need {
        Atom::Has { items, count } => count - held(s, items),
        _ => 0,
    }
}
/** `Math.ceil(a / b)`. */
fn ceil_div(a: i64, b: f64) -> i64 {
    (a as f64 / b).ceil() as i64
}

const LIQUIDS: &[&str] = &["water", "lava"];

/** A free cell to step into right next to the bot, `None` when it is walled in. */
fn free_neighbour(s: &State, avoid: Pos) -> Option<Pos> {
    let sides: Vec<Pos> = [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().map(|(dx, dz)| Pos { x: s.at.x + dx, y: s.at.y, z: s.at.z + dz }).collect();
    let room_at = |p: Pos| p != avoid && cell_at(s, p) == AIR && cell_at(s, Pos { y: p.y + 1, ..p }) == AIR;
    // Something to stand on: not a hole, and not water, which would close over the bot's head.
    let ground = |p: Pos| {
        let under = cell_at(s, Pos { y: p.y - 1, ..p });
        under != AIR && !LIQUIDS.contains(&under)
    };
    // Level with the bot, else one step up: down a hole it has to fill, the sides are the ground around.
    sides.iter().copied().find(|p| ground(*p) && room_at(*p)).or_else(|| sides.iter().map(|p| Pos { y: p.y + 1, ..*p }).find(|p| ground(*p) && room_at(*p)))
}

struct Craft;
impl Operator for Craft {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        let Atom::Has { items, .. } = need else { return Vec::new() };
        let gap = missing(need, s);
        items.iter().flat_map(|item| index_of(know).recipes.get(item).into_iter().flatten().map(move |recipe| Action::Craft { recipe: *recipe, times: ceil_div(gap, know.recipes[*recipe].count as f64) })).collect()
    }
    fn needs(&self, action: &Action, _s: &State, know: &Knowledge) -> Needs {
        let Action::Craft { recipe, times } = action else { return Needs::default() };
        let recipe = &know.recipes[*recipe];
        let consumes = recipe.ingredients.iter().map(|(item, n)| (item.clone(), n * times)).collect();
        // The table is put down once and stays there for the crafts that follow.
        Needs { requires: if recipe.table { vec![Atom::Station { block: "crafting_table".to_string() }.into()] } else { Vec::new() }, consumes }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        1.0
    }
    fn apply(&self, action: &Action, s: &mut State, know: &Knowledge) {
        let Action::Craft { recipe, times } = action else { return };
        let recipe = &know.recipes[*recipe];
        for (item, n) in &recipe.ingredients {
            add(s, item, -n * times);
        }
        add(s, &recipe.item, recipe.count * times);
    }
    fn merge(&self, a: &Action, b: &Action) -> Option<Action> {
        match (a, b) {
            (Action::Craft { recipe, times }, Action::Craft { recipe: other, times: more }) if recipe == other => Some(Action::Craft { recipe: *recipe, times: times + more }),
            _ => None,
        }
    }
}

struct Mine;
impl Operator for Mine {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        let Atom::Has { items, .. } = need else { return Vec::new() };
        let gap = missing(need, s);
        // Wood out of sight is a trip (often from deep down, for sticks and torches): a few logs
        // come back from it, not the one asked for, or the next stick means the same trip again.
        let count = |block: &str| if is_log(block) && !s.visible.contains_key(block) { gap.max(LOGS_PER_TRIP) } else { gap };
        items.iter().flat_map(|item| index_of(know).drops.get(item).into_iter().flatten().map(move |drop| Action::Mine { block: drop.block.clone(), item: item.clone(), count: count(&drop.block) })).collect()
    }
    fn needs(&self, action: &Action, s: &State, know: &Knowledge) -> Needs {
        let Action::Mine { block, .. } = action else { return Needs::default() };
        let tools = index_of(know).tools.get(block).map_or(&[][..], Vec::as_slice);
        // The tool first, then the search: nobody goes down to the diamonds before having the pickaxe for them.
        // Any tool able to harvest the block will do: the planner takes the one that is easiest to get.
        let mut requires = tool_kit(s, tools, know);
        requires.push(Atom::Sees { what: vec![block.clone()] }.into());
        Needs { requires, consumes: IndexMap::new() }
    }
    // Among blocks in sight, the nearer one wins: stone next door rather than deepslate fifty levels down.
    // And a tree that will be sown back, its saplings being carried, is worth a few steps more than
    // one that leaves a gap: in a mixed forest the wood taken is the one of the saplings found.
    fn cost(&self, action: &Action, s: &State, know: &Knowledge) -> f64 {
        let Action::Mine { block, count: wanted, .. } = action else { return 0.0 };
        let sown = know.sown_back.get(block).is_some_and(|back| count(s, &back.seed) >= back.count);
        1.0 + (s.visible.get(block).copied().unwrap_or(0.0) / 16.0).min(4.5) + *wanted as f64 * 0.02 - if sown { SOWN_BACK } else { 0.0 }
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Mine { item, count, .. } = action else { return };
        add(s, item, *count);
    }
    fn merge(&self, a: &Action, b: &Action) -> Option<Action> {
        match (a, b) {
            (Action::Mine { block, item, count }, Action::Mine { block: other_block, item: other_item, count: more }) if block == other_block && item == other_item => {
                Some(Action::Mine { block: block.clone(), item: item.clone(), count: count + more })
            }
            _ => None,
        }
    }
}

/**
 * Fuels worth weighing: what is carried, coal and charcoal, and the wood in sight.
 * With no wood around every log costs the same trip, so one stands for all.
 */
fn fuel_choices<'a>(s: &State, know: &'a Knowledge) -> Vec<(&'a String, f64)> {
    let mut chosen: Vec<(&String, f64)> = know.fuels.iter().filter(|(fuel, _)| count(s, fuel) > 0 || *fuel == "coal" || *fuel == "charcoal" || s.visible.contains_key(*fuel)).map(|(fuel, smelts)| (fuel, *smelts)).collect();
    if !chosen.iter().any(|(fuel, _)| fuel.ends_with("_log")) {
        if let Some((fuel, smelts)) = know.fuels.iter().find(|(fuel, _)| fuel.ends_with("_log")) {
            chosen.push((fuel, *smelts));
        }
    }
    chosen
}

struct Smelt;
impl Operator for Smelt {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        let Atom::Has { items, .. } = need else { return Vec::new() };
        let gap = missing(need, s);
        let mut found = Vec::new();
        for output in items {
            for input in know.smelting.get(output).into_iter().flatten() {
                for (fuel, smelts) in fuel_choices(s, know) {
                    found.push(Action::Smelt { output: output.clone(), input: input.clone(), count: gap, fuel: fuel.clone(), fuel_count: ceil_div(gap, smelts) });
                }
            }
        }
        found
    }
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Smelt { input, count, fuel, fuel_count, .. } = action else { return Needs::default() };
        let mut consumes: IndexMap<String, i64> = IndexMap::new();
        consumes.insert(input.clone(), *count);
        *consumes.entry(fuel.clone()).or_insert(0) += fuel_count;
        Needs { requires: vec![Atom::Station { block: "furnace".to_string() }.into()], consumes }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        3.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Smelt { output, input, count, fuel, fuel_count } = action else { return };
        add(s, input, -count);
        add(s, fuel, -fuel_count);
        add(s, output, *count);
    }
    fn merge(&self, a: &Action, b: &Action) -> Option<Action> {
        match (a, b) {
            (Action::Smelt { output, input, count, fuel, fuel_count }, Action::Smelt { output: other_output, input: other_input, count: more, fuel: other_fuel, fuel_count: more_fuel })
                if input == other_input && output == other_output && fuel == other_fuel =>
            {
                Some(Action::Smelt { output: output.clone(), input: input.clone(), count: count + more, fuel: fuel.clone(), fuel_count: fuel_count + more_fuel })
            }
            _ => None,
        }
    }
}

/** The best weapon carried (null for bare hands), then every better one that could be made first. */
fn weapon_choices(s: &State, know: &Knowledge) -> Vec<Option<String>> {
    let mut carried: Vec<(&String, i64)> = know.weapons.iter().filter(|(weapon, _)| count(s, weapon) > 0).map(|(weapon, damage)| (weapon, *damage)).collect();
    carried.sort_by_key(|a| std::cmp::Reverse(a.1));
    let damage = carried.first().map_or(1, |(_, damage)| *damage);
    let mut better: Vec<(&String, i64)> = know.weapons.iter().filter(|(weapon, hits)| count(s, weapon) == 0 && **hits > damage).map(|(weapon, hits)| (weapon, *hits)).collect();
    better.sort_by_key(|a| a.1);
    // The next two steps up are enough to weigh: nobody forges a diamond sword to kill a sheep.
    std::iter::once(None).chain(better.into_iter().take(2).map(|(weapon, _)| Some(weapon.clone()))).collect()
}

struct Hunt;
impl Operator for Hunt {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        let Atom::Has { items, .. } = need else { return Vec::new() };
        let gap = missing(need, s);
        let mut found = Vec::new();
        for item in items {
            for mob in index_of(know).hunted.get(item).into_iter().flatten() {
                for weapon in weapon_choices(s, know) {
                    found.push(Action::Hunt { mob: mob.clone(), item: item.clone(), count: gap, weapon });
                }
            }
        }
        found
    }
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Hunt { mob, weapon, .. } = action else { return Needs::default() };
        let mut requires: Vec<Condition> = vec![Atom::Sees { what: vec![mob.clone()] }.into()];
        if let Some(weapon) = weapon {
            requires.push(has(&[weapon], 1).into());
        }
        Needs { requires, consumes: IndexMap::new() }
    }
    // A fight is paid in blows: a weapon is worth making when there are several animals to kill.
    fn cost(&self, action: &Action, s: &State, know: &Knowledge) -> f64 {
        let Action::Hunt { mob, item, count: wanted, weapon } = action else { return 0.0 };
        let Some(mob) = know.mobs.get(mob) else { return f64::INFINITY };
        let carried = know.weapons.iter().map(|(weapon, damage)| if count(s, weapon) > 0 { *damage } else { 1 }).fold(1, i64::max);
        let damage = match weapon {
            None => carried,
            Some(weapon) => know.weapons.get(weapon).copied().unwrap_or(1),
        };
        let kills = (*wanted as f64 / mob.drops.get(item).copied().unwrap_or(1) as f64).ceil();
        1.0 + kills * (mob.health as f64 / damage as f64).ceil() * 0.25
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Hunt { item, count, .. } = action else { return };
        add(s, item, *count);
    }
    fn merge(&self, a: &Action, b: &Action) -> Option<Action> {
        match (a, b) {
            (Action::Hunt { mob, item, count, weapon }, Action::Hunt { mob: other_mob, item: other_item, count: more, weapon: other_weapon }) if mob == other_mob && item == other_item && weapon == other_weapon => {
                Some(Action::Hunt { mob: mob.clone(), item: item.clone(), count: count + more, weapon: weapon.clone() })
            }
            _ => None,
        }
    }
}

struct Explore;
impl Operator for Explore {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        match need {
            // Ore is not found by walking around: that is the prospector's job.
            // Nor are blocks that only exist where someone left them: nobody goes looking for loose cobblestone.
            Atom::Sees { what } => {
                let walkable = what.iter().any(|kind| !know.underground.contains_key(kind) && !left_by_someone(kind, s) && sought_on_foot(kind, s));
                if walkable {
                    vec![Action::Explore { what: what.clone(), key: None }]
                } else {
                    Vec::new()
                }
            }
            Atom::Explored { key, .. } => vec![Action::Explore { what: Vec::new(), key: Some(key.clone()) }],
            _ => Vec::new(),
        }
    }
    fn needs(&self, _action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        Needs::default()
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        6.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Explore { what, key } = action else { return };
        s.assumed.extend(what.iter().cloned());
        if let Some(key) = key {
            bump(s, key, 1);
        }
    }
}

struct Prospect;
impl Operator for Prospect {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        let Atom::Sees { what } = need else { return Vec::new() };
        // Digging down is for what lies in the world the bot is in: stone and the ores in the overworld, ancient debris in the nether
        // (the nether is all one rock, and the rest of its ores lie in its walls, in sight of whoever walks about).
        let ore = what.iter().find(|kind| know.underground.contains_key(*kind) && scarce_kind(kind).and_then(|rare| rare.world.as_deref()).unwrap_or("overworld") == s.dimension);
        match ore {
            None => Vec::new(),
            Some(ore) => vec![Action::Prospect { what: what.clone(), level: know.underground[ore] }],
        }
    }
    // A gallery is lit as it is dug. Torches are made first when coal is at hand; going back up
    // for them is not worth it, so without coal the bot digs with what it has.
    fn needs(&self, action: &Action, s: &State, know: &Knowledge) -> Needs {
        let Action::Prospect { what, .. } = action else { return Needs::default() };
        let mut requires: Vec<Condition> = Vec::new();
        // Digging through rock takes a pickaxe, and one that lasts. Reaching the first stone takes
        // none: there is only earth above it.
        // A stone pickaxe for the rock (the digging spares the better ones, see breakBlockAt): an
        // iron one wears out in a single descent to the diamonds, and costs a trip for ore.
        let sturdy = if what.iter().any(|kind| kind == "stone") { Vec::new() } else { sturdy_tools(index_of(know).tools.get("stone").map_or(&[][..], Vec::as_slice)) };
        // The nether has no rock to make a stone pickaxe of: one that is carried, or one of the others, is what serves.
        let tools: Vec<String> = if s.dimension != "overworld" {
            sturdy.into_iter().filter(|tool| !remade_from_rock(tool, know)).collect()
        } else if sturdy.iter().any(|tool| tool == "stone_pickaxe") {
            vec!["stone_pickaxe".to_string()]
        } else {
            sturdy
        };
        requires.extend(tool_kit(s, &tools, know));
        // Nothing to eat down there either: a few meals go along.
        if !tools.is_empty() {
            requires.push(Atom::Has { items: know.foods.keys().cloned().collect(), count: PROVISIONS }.into());
        }
        // Not in the nether: no monster spawns there for want of light, and a torch asks for wood, which that world has none of.
        if s.dimension == "overworld" && count(s, "torch") < TORCHES_FOR_A_GALLERY && count(s, "coal") + count(s, "charcoal") > 0 {
            requires.push(has(&["torch"], TORCHES_FOR_A_GALLERY).into());
        }
        Needs { requires, consumes: IndexMap::new() }
    }
    // The deeper it lies, the longer the way down: stone under the grass rather than deepslate.
    fn cost(&self, action: &Action, s: &State, _know: &Knowledge) -> f64 {
        let Action::Prospect { level, .. } = action else { return 0.0 };
        4.0 + ((s.at.y - level).max(0)) as f64 / 16.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Prospect { what, .. } = action else { return };
        s.assumed.extend(what.iter().cloned());
    }
}

struct Place;
impl Operator for Place {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        match need {
            // Nothing to rest a block on, and no neighbour to come: shore it up from below, down to the ground.
            Atom::Support { cell } if s.last_resort => {
                let below = Pos { y: cell.y - 1, ..*cell };
                if cell_at(s, below) == AIR {
                    FILLERS.iter().map(|block| Action::Place { block: block.to_string(), at: below }).collect()
                } else {
                    Vec::new()
                }
            }
            // Lighting a spot is putting a torch down where one stands.
            Atom::Lit { .. } => vec![Action::Place { block: "torch".to_string(), at: s.at }],
            Atom::Block { at, blocks } => {
                let there = cell_at(s, *at);
                if blocks.iter().any(|block| block == there) {
                    return Vec::new();
                }
                // Some blocks come about otherwise than by being put down: a portal is lit, earth is tilled.
                blocks.iter().filter(|block| *block != AIR && !is_made_by_use(block, know)).map(|block| Action::Place { block: block.clone(), at: *at }).collect()
            }
            _ => Vec::new(),
        }
    }
    fn needs(&self, action: &Action, s: &State, know: &Knowledge) -> Needs {
        let Action::Place { block, at } = action else { return Needs::default() };
        let at = *at;
        let mut requires: Vec<Condition> = Vec::new();
        // Whatever is in the way goes first.
        if cell_at(s, at) != AIR {
            requires.push(Atom::Block { at, blocks: vec![AIR.to_string()] }.into());
        }
        // A block needs something to rest against. Nothing provides it: a cell in mid-air waits
        // for its neighbours to be built, and is reported when it never gets one.
        requires.push(Atom::Support { cell: at }.into());
        // Never wall oneself in: step out of a cell before filling it. A torch can go at one's feet,
        // but not a seed: sowing under one's own feet takes a jump, and landing on tilled earth tramples it.
        if !know.passable.contains(block) || know.grows_on.contains_key(block) {
            requires.push(Atom::Off { cell: at }.into());
        }
        // What grows needs its ground: wheat goes on farmland.
        if let Some(ground) = know.grows_on.get(block) {
            requires.push(Atom::Block { at: Pos { y: at.y - 1, ..at }, blocks: ground.clone() }.into());
        }
        // What only holds out of the light is not put down in it.
        if know.dim.contains_key(block) {
            requires.push(Atom::Dim { at }.into());
        }
        // What hangs on a side needs its hold first: the neighbour that is one already, or is going to be.
        if let Some(hold) = know.hangs_on.get(block) {
            let sides: Vec<Pos> = neighbours(at).into_iter().filter(|p| p.y == at.y).collect();
            let holds_there = |p: &&Pos| hold.iter().any(|block| block == cell_at(s, **p));
            let wanted_there = |p: &&Pos| s.wanted.get(&key(**p)).is_some_and(|blocks| blocks.iter().any(|block| hold.contains(block)));
            let side = sides.iter().find(holds_there).or_else(|| sides.iter().find(wanted_there)).or(sides.first());
            if let Some(side) = side {
                requires.push(Atom::Block { at: *side, blocks: hold.clone() }.into());
            }
        }
        // What hangs under a block needs that block over it.
        if let Some(ceiling) = know.hangs_under.get(block) {
            requires.push(Atom::Block { at: Pos { y: at.y + 1, ..at }, blocks: ceiling.clone() }.into());
        }
        // Some blocks are put down with an item of another name: wheat, with seeds.
        let mut consumes = IndexMap::new();
        consumes.insert(know.placed_with.get(block).unwrap_or(block).clone(), 1);
        Needs { requires, consumes }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        1.0
    }
    fn apply(&self, action: &Action, s: &mut State, know: &Knowledge) {
        let Action::Place { block, at } = action else { return };
        // What leaves the bags is what the block is put down with: seeds, not wheat.
        add(s, know.placed_with.get(block).unwrap_or(block), -1);
        s.cells.insert(key(*at), block.clone());
        if block == "torch" {
            s.light = 14;
        }
    }
}

// A crafting table or a furnace is put down once, serves every craft that follows, and is
// taken back when the bot leaves or needs to be carrying it.
struct Put;
impl Operator for Put {
    fn propose(&self, need: &Atom, _s: &State, _know: &Knowledge) -> Vec<Action> {
        match need {
            Atom::Station { block } => vec![Action::Put { block: block.clone() }],
            _ => Vec::new(),
        }
    }
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Put { block } = action else { return Needs::default() };
        let mut consumes = IndexMap::new();
        consumes.insert(block.clone(), 1);
        Needs { requires: Vec::new(), consumes }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        1.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Put { block } = action else { return };
        add(s, block, -1);
        s.stations.push(block.clone());
        s.placed.push(block.clone());
    }
}

struct Collect;
impl Operator for Collect {
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        let Atom::Has { items, .. } = need else { return Vec::new() };
        items.iter().filter(|item| s.placed.contains(item)).map(|block| Action::Collect { block: block.clone() }).collect()
    }
    // Only a station that stands there can be taken back: said here, not only when proposing, so
    // that whoever checks a plan step by step (keep_course) sees it too.
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Collect { block } = action else { return Needs::default() };
        Needs { requires: vec![Atom::Station { block: block.clone() }.into()], consumes: IndexMap::new() }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        0.5
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Collect { block } = action else { return };
        add(s, block, 1);
        s.placed.retain(|placed| placed != block);
        s.stations.retain(|station| station != block);
    }
}

struct Dig;
impl Operator for Dig {
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        match need {
            Atom::Block { at, blocks } if blocks.iter().any(|block| block == AIR) && cell_at(s, *at) != AIR => vec![Action::Dig { at: *at }],
            _ => Vec::new(),
        }
    }
    fn needs(&self, action: &Action, s: &State, know: &Knowledge) -> Needs {
        let Action::Dig { at } = action else { return Needs::default() };
        let tools = sturdy_tools(index_of(know).tools.get(cell_at(s, *at)).map_or(&[][..], Vec::as_slice));
        Needs { requires: tool_kit(s, &tools, know), consumes: IndexMap::new() }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        1.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Dig { at } = action else { return };
        s.cells.insert(key(*at), AIR.to_string());
    }
}

struct Move;
impl Operator for Move {
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        match need {
            Atom::Near { to, within } => {
                // A player who is not around cannot be walked to.
                if let Target::Player(player) = to {
                    if !s.players.contains_key(player) {
                        return Vec::new();
                    }
                }
                vec![Action::Move { to: to.clone(), within: *within }]
            }
            Atom::Off { cell } => match free_neighbour(s, *cell) {
                Some(free) => vec![Action::Move { to: Target::Pos(free), within: 0.0 }],
                None => Vec::new(),
            },
            _ => Vec::new(),
        }
    }
    fn needs(&self, _action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        Needs::default()
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        0.5
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Move { to, within } = action else { return };
        match to {
            Target::Itself => {}
            Target::Player(name) => {
                if let Some(player) = s.players.get_mut(name) {
                    player.distance = player.distance.min(*within);
                }
            }
            Target::Pos(goal) => {
                let d = dist(s.at, *goal);
                if d <= *within {
                    return;
                }
                // Stop one block short of the limit, so that rounding to a cell stays within it.
                let stop = (within - 1.0).max(0.0);
                s.at = round(
                    goal.x as f64 + ((s.at.x - goal.x) as f64 / d) * stop,
                    goal.y as f64 + ((s.at.y - goal.y) as f64 / d) * stop,
                    goal.z as f64 + ((s.at.z - goal.z) as f64 / d) * stop,
                );
            }
        }
    }
}

/** How many blocks of one world a block of each is worth in the other: a block of the nether is eight of the overworld. */
const SCALE: &[(&str, f64)] = &[("overworld", 1.0), ("the_nether", 8.0)];
fn scale_of(dimension: &str) -> Option<f64> {
    SCALE.iter().find(|(world, _)| *world == dimension).map(|(_, scale)| *scale)
}
/** Close enough to a portal to walk into it. */
const PORTAL_REACH: f64 = 3.0;

struct Cross;
impl Operator for Cross {
    // A nether portal links the overworld and the nether, and nothing else: the End is not reached through one.
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        let (Atom::In { dimension }, Some(portal)) = (need, s.portals.first()) else { return Vec::new() };
        if *dimension == s.dimension || scale_of(dimension).is_none() || scale_of(&s.dimension).is_none() {
            return Vec::new();
        }
        vec![Action::Cross { portal: *portal, dimension: dimension.clone() }]
    }
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Cross { portal, .. } = action else { return Needs::default() };
        Needs { requires: vec![Atom::Near { to: Target::Pos(*portal), within: PORTAL_REACH }.into()], consumes: IndexMap::new() }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        3.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Cross { dimension, .. } = action else { return };
        let scale = scale_of(&s.dimension).unwrap_or(1.0) / scale_of(dimension).unwrap_or(1.0);
        s.at = round(s.at.x as f64 * scale, s.at.y as f64, s.at.z as f64 * scale);
        s.dimension = dimension.clone();
        // The portals known were those of the world left behind.
        s.portals = Vec::new();
    }
}

struct Give;
impl Operator for Give {
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        let Atom::Delivered { key, to: Recipient::Player(player), item, count } = need else { return Vec::new() };
        if !s.players.contains_key(player) {
            return Vec::new();
        }
        vec![Action::Give { key: key.clone(), player: player.clone(), item: item.clone(), count: count - s.ledger.get(key).copied().unwrap_or(0) }]
    }
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Give { item, count, .. } = action else { return Needs::default() };
        let mut consumes = IndexMap::new();
        consumes.insert(item.clone(), *count);
        Needs { requires: Vec::new(), consumes }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        1.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Give { key, item, count, .. } = action else { return };
        add(s, item, -count);
        bump(s, key, *count);
    }
}

/** Near enough to a container to open it. */
const CONTAINER_REACH: f64 = 3.0;

struct Store;
impl Operator for Store {
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        let Atom::Delivered { key, to: Recipient::Chest, item, count } = need else { return Vec::new() };
        let left = count - s.ledger.get(key).copied().unwrap_or(0);
        // A chest close by is used as it stands; otherwise the nearest one known is walked to.
        if s.chest {
            return vec![Action::Store { key: key.clone(), item: item.clone(), count: left, at: None }];
        }
        match s.depots.first() {
            Some(depot) => vec![Action::Store { key: key.clone(), item: item.clone(), count: left, at: Some(*depot) }],
            None => Vec::new(),
        }
    }
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Store { item, count, at, .. } = action else { return Needs::default() };
        let mut consumes = IndexMap::new();
        consumes.insert(item.clone(), *count);
        Needs { requires: at.iter().map(|at| Atom::Near { to: Target::Pos(*at), within: CONTAINER_REACH }.into()).collect(), consumes }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        1.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Store { key, item, count, .. } = action else { return };
        add(s, item, -count);
        bump(s, key, *count);
    }
}

/**
 * Taking what was seen in a chest: cheaper than any way of making or finding the same thing,
 * for it is one walk to a place already known, dearer only with the walk's length.
 */
struct Take;
impl Operator for Take {
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        let Atom::Has { items, count } = need else { return Vec::new() };
        let wanted = count - held(s, items);
        if wanted <= 0 {
            return Vec::new();
        }
        let mut found = Vec::new();
        for stock in &s.stocks {
            for item in items {
                let there = stock.items.get(item).copied().unwrap_or(0);
                if there > 0 {
                    found.push(Action::Take { item: item.clone(), count: wanted.min(there), at: stock.at });
                }
            }
        }
        found
    }
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Take { at, .. } = action else { return Needs::default() };
        Needs { requires: vec![Atom::Near { to: Target::Pos(*at), within: CONTAINER_REACH }.into()], consumes: IndexMap::new() }
    }
    fn cost(&self, action: &Action, s: &State, _know: &Knowledge) -> f64 {
        let Action::Take { at, .. } = action else { return 0.0 };
        0.5 + dist(s.at, *at) / 64.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Take { item, count, at } = action else { return };
        add(s, item, *count);
        // What was taken is no longer there: a second look at the same chest finds less.
        if let Some(stock) = s.stocks.iter_mut().find(|found| found.at == *at) {
            let left = (stock.items.get(item).copied().unwrap_or(0) - count).max(0);
            stock.items.insert(item.clone(), left);
        }
    }
    fn merge(&self, a: &Action, b: &Action) -> Option<Action> {
        match (a, b) {
            (Action::Take { item, count, at }, Action::Take { item: other_item, count: more, at: other_at }) if item == other_item && at == other_at => Some(Action::Take { item: item.clone(), count: count + more, at: *at }),
            _ => None,
        }
    }
}

// ---- bricks 4, 7 and 9: using what is in hand ------------------------------------
// One operator per brick, whatever the item: what a hoe, a bucket or flint and steel does is
// a line of the knowledge table.

/** `Number(text)` for the coordinate of a cell key; 0 for what is not one. */
fn coordinate(text: Option<&str>) -> i64 {
    text.and_then(|text| text.parse().ok()).unwrap_or(0)
}

/** The nearest cell on the same level, within reach, that the goal wants holding `near.block`; `None` when there is none. */
fn keeper_of(at: Pos, near: &LastsNear, s: &State) -> Option<Pos> {
    let mut best: Option<Pos> = None;
    let mut best_distance = i64::MAX;
    for (cell, blocks) in &s.wanted {
        if !blocks.contains(&near.block) {
            continue;
        }
        let mut parts = cell.split(',');
        let (x, y, z) = (coordinate(parts.next()), coordinate(parts.next()), coordinate(parts.next()));
        let distance = (x - at.x).abs().max((z - at.z).abs());
        if y != at.y || distance > near.within || distance >= best_distance {
            continue;
        }
        best = Some(Pos { x, y, z });
        best_distance = distance;
    }
    best
}

struct Use;
impl Operator for Use {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        let mut found = Vec::new();
        for (index, entry) in know.uses.iter().enumerate() {
            // A cell that must hold what this use makes.
            if let (Atom::Block { at, blocks }, Some(change)) = (need, &entry.change) {
                let there = cell_at(s, *at);
                if !blocks.iter().any(|block| block == there) && change.into.iter().any(|block| blocks.contains(block)) {
                    found.push(Action::Use { r#use: index, at: Some(*at) });
                }
            }
            // An item it gives, or a kind of block it brings about, from the nearest block of the right kind.
            let gives = matches!(need, Atom::Has { items, .. } if items.iter().any(|item| entry.gives.get(item).copied().unwrap_or(0) > 0));
            let reveals = matches!((need, &entry.reveals), (Atom::Sees { what }, Some(revealed)) if what.contains(revealed));
            if entry.change.is_none() && (gives || reveals) {
                found.push(Action::Use { r#use: index, at: None });
            }
        }
        found
    }
    fn needs(&self, action: &Action, s: &State, know: &Knowledge) -> Needs {
        let Action::Use { r#use, at } = action else { return Needs::default() };
        let entry = &know.uses[*r#use];
        let mut requires: Vec<Condition> = Vec::new();
        // The item is needed in hand, unless it is used up, in which case it is counted with what the use takes.
        let used_up = entry.tools.iter().any(|tool| entry.takes.get(tool).copied().unwrap_or(0) > 0);
        if !used_up && held(s, &entry.tools) == 0 {
            requires.push(has(&entry.tools, 1).into());
        }
        match at {
            None => {
                if let UsedOn::Blocks(on) = &entry.on {
                    requires.push(Atom::Sees { what: on.clone() }.into());
                }
            }
            Some(at) if entry.change.as_ref().is_some_and(|change| change.cell == ChangedCell::Itself) => {
                // Only the right ground can be worked: anything else there is replaced first.
                if let UsedOn::Blocks(on) = &entry.on {
                    if !on.iter().any(|block| block == cell_at(s, *at)) {
                        requires.push(Atom::Block { at: *at, blocks: on.clone() }.into());
                    }
                }
                // Worked from above: whatever solid stands on it goes first.
                let top = Pos { x: at.x, y: at.y + 1, z: at.z };
                if entry.open && cell_at(s, top) != AIR && !know.placed_with.contains_key(cell_at(s, top)) {
                    requires.push(Atom::Block { at: top, blocks: vec![AIR.to_string()] }.into());
                }
                // What it makes would not last without the block the goal puts close by: that block first.
                // With none planned, it only lasts once something is put on it: what goes there is in the
                // bags before the work starts, so that it goes down right after.
                if let Some(lasts_near) = &entry.lasts_near {
                    if let Some(keeper) = keeper_of(*at, lasts_near, s) {
                        requires.push(Atom::Block { at: keeper, blocks: vec![lasts_near.block.clone()] }.into());
                    } else {
                        let sown: Vec<String> = s.wanted.get(&key(top)).into_iter().flatten().filter_map(|block| know.placed_with.get(block).filter(|seed| !seed.is_empty()).cloned()).collect();
                        if !sown.is_empty() && held(s, &sown) == 0 {
                            requires.push(has(&sown, 1).into());
                        }
                    }
                }
            }
            Some(at) => {
                if cell_at(s, *at) != AIR {
                    requires.push(Atom::Block { at: *at, blocks: vec![AIR.to_string()] }.into());
                }
            }
        }
        Needs { requires, consumes: entry.takes.clone() }
    }
    fn cost(&self, action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        match action {
            Action::Use { at: None, .. } => 2.0,
            _ => 1.0,
        }
    }
    fn apply(&self, action: &Action, s: &mut State, know: &Knowledge) {
        let Action::Use { r#use, at } = action else { return };
        let entry = &know.uses[*r#use];
        for (item, n) in &entry.takes {
            add(s, item, -n);
        }
        for (item, n) in &entry.gives {
            add(s, item, *n);
        }
        if let (Some(at), Some(change)) = (at, &entry.change) {
            if let Some(into) = change.into.first() {
                s.cells.insert(key(*at), into.clone());
            }
        }
        if let Some(revealed) = &entry.reveals {
            s.assumed.push(revealed.clone());
        }
    }
}

struct UseOnEntity;
impl Operator for UseOnEntity {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        let Atom::Has { items, .. } = need else { return Vec::new() };
        let gap = missing(need, s);
        let mut found = Vec::new();
        for (index, entry) in know.entity_uses.iter().enumerate() {
            for item in items.iter().filter(|item| entry.gives.get(*item).copied().unwrap_or(0) > 0) {
                found.push(Action::UseOnEntity { r#use: index, item: item.clone(), count: gap });
            }
        }
        found
    }
    fn needs(&self, action: &Action, s: &State, know: &Knowledge) -> Needs {
        let Action::UseOnEntity { r#use, count, .. } = action else { return Needs::default() };
        let entry = &know.entity_uses[*r#use];
        // As for a block: an item used up is counted with what the use takes, not asked for in hand.
        let used_up = entry.tools.iter().any(|tool| entry.takes.get(tool).copied().unwrap_or(0) > 0);
        let mut requires: Vec<Condition> = if !used_up && held(s, &entry.tools) == 0 { vec![has(&entry.tools, 1).into()] } else { Vec::new() };
        requires.push(Atom::Sees { what: vec![entry.on.clone()] }.into());
        Needs { requires, consumes: entry.takes.iter().map(|(item, n)| (item.clone(), n * count)).collect() }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        1.5
    }
    fn apply(&self, action: &Action, s: &mut State, know: &Knowledge) {
        let Action::UseOnEntity { r#use, item, count } = action else { return };
        let entry = &know.entity_uses[*r#use];
        for (taken, n) in &entry.takes {
            add(s, taken, -n * count);
        }
        add(s, item, *count);
    }
    fn merge(&self, a: &Action, b: &Action) -> Option<Action> {
        match (a, b) {
            (Action::UseOnEntity { r#use, item, count }, Action::UseOnEntity { r#use: other_use, item: other_item, count: more }) if r#use == other_use && item == other_item => {
                Some(Action::UseOnEntity { r#use: *r#use, item: item.clone(), count: count + more })
            }
            _ => None,
        }
    }
}

struct Consume;
impl Operator for Consume {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        let Atom::Fed { min } = need else { return Vec::new() };
        let gap = hunger_target(*min, s) - s.food;
        know.foods.iter().map(|(item, value)| Action::Consume { item: item.clone(), times: ceil_div(gap, *value as f64) }).collect()
    }
    fn needs(&self, action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        let Action::Consume { item, times } = action else { return Needs::default() };
        let mut consumes = IndexMap::new();
        consumes.insert(item.clone(), *times);
        Needs { requires: Vec::new(), consumes }
    }
    fn cost(&self, action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        let Action::Consume { times, .. } = action else { return 0.0 };
        *times as f64
    }
    fn apply(&self, action: &Action, s: &mut State, know: &Knowledge) {
        let Action::Consume { item, times } = action else { return };
        add(s, item, -times);
        s.food = (s.food + know.foods.get(item).copied().unwrap_or(0) * times).min(20);
    }
}

/** The blocks that come from using an item, not from being put down. */
fn is_made_by_use(block: &str, know: &Knowledge) -> bool {
    know.memo.made_by_use.get_or_init(|| know.uses.iter().flat_map(|entry| entry.change.iter().flat_map(|change| change.into.iter().cloned())).collect::<IndexSet<String>>()).contains(block)
}

struct Surface;
impl Operator for Surface {
    fn propose(&self, need: &Atom, _s: &State, _know: &Knowledge) -> Vec<Action> {
        match need {
            Atom::Breath { .. } => vec![Action::Surface],
            _ => Vec::new(),
        }
    }
    fn needs(&self, _action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        Needs::default()
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        1.0
    }
    fn apply(&self, _action: &Action, s: &mut State, _know: &Knowledge) {
        s.air = 20;
    }
}

struct Fight;
impl Operator for Fight {
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        let Atom::Clear { within } = need else { return Vec::new() };
        match threats_within(s, *within).first() {
            Some(nearest) if !AVOIDED.contains(&nearest.kind.as_str()) => vec![Action::Fight { within: within.max(FIGHT_RANGE) }],
            _ => Vec::new(),
        }
    }
    // Nobody takes on a monster with bare hands: a sword first, made on the spot when the makings are there.
    fn needs(&self, _action: &Action, s: &State, know: &Knowledge) -> Needs {
        let weapons: Vec<String> = know.weapons.keys().cloned().collect();
        Needs { requires: if held(s, &weapons) > 0 { Vec::new() } else { vec![Atom::Has { items: weapons, count: 1 }.into()] }, consumes: IndexMap::new() }
    }
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        2.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Fight { within } = action else { return };
        let here = s.at;
        s.threats.retain(|threat| dist(threat.at, here) > *within);
    }
}

struct Flee;
impl Operator for Flee {
    fn propose(&self, need: &Atom, s: &State, _know: &Knowledge) -> Vec<Action> {
        match need {
            Atom::Safe { within, .. } => vec![Action::Flee { distance: within + 4.0 }],
            Atom::Clear { within } if !threats_within(s, *within).is_empty() => vec![Action::Flee { distance: within + 10.0 }],
            _ => Vec::new(),
        }
    }
    fn needs(&self, _action: &Action, _s: &State, _know: &Knowledge) -> Needs {
        Needs::default()
    }
    // Running away is always possible, and dearer than a fight one is armed for.
    fn cost(&self, _action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        5.0
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Flee { distance } = action else { return };
        let Some(threat) = threats_within(s, f64::INFINITY).first().map(|threat| threat.at) else { return };
        let d = dist(s.at, threat);
        let away = if d == 0.0 { (1.0, 0.0) } else { ((s.at.x - threat.x) as f64 / d, (s.at.z - threat.z) as f64 / d) };
        s.at = round(threat.x as f64 + away.0 * distance, s.at.y as f64, threat.z as f64 + away.1 * distance);
    }
}

// ---- animals kept: led to a spot, bred there -------------------------------------
// What each animal follows and is bred with is the `livestock` line of the knowledge table.

/** The herd a condition counts, as it stands in the state. */
fn herd_of<'a>(s: &'a mut State, mob: &str, at: Pos) -> &'a mut Herd {
    s.herds.entry(herd_key(mob, at)).or_default()
}

struct HerdOp;
impl Operator for HerdOp {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        // Leading brings grown ones: no help when young ones are wanted.
        let Atom::Creatures { mob, at, within, count, of } = need else { return Vec::new() };
        if *of == Some(Age::Young) || !know.livestock.contains_key(mob) {
            return Vec::new();
        }
        let gap = count - herd_count(s, mob, *at, *of);
        if gap <= 0 {
            return Vec::new();
        }
        // Only grown ones that are not there yet can be led there. None in sight: more may be found
        // further off (the search is what `sees` asks for); some in sight, all there already: none to lead.
        let around = s.animals.get(mob).copied().unwrap_or(0);
        let free = around - herd_count(s, mob, *at, Some(Age::Grown));
        let in_sight = s.visible.contains_key(mob) || s.assumed.contains(mob);
        let led = if in_sight && around > 0 { gap.min(free) } else { gap };
        if led <= 0 {
            return Vec::new();
        }
        let total = herd_count(s, mob, *at, None) + led;
        vec![Action::Herd { mob: mob.clone(), at: *at, within: *within, count: led, total }]
    }
    // They follow whoever holds their food, and have to be found first.
    fn needs(&self, action: &Action, _s: &State, know: &Knowledge) -> Needs {
        let Action::Herd { mob, .. } = action else { return Needs::default() };
        let food = know.livestock.get(mob).map_or(&[][..], Vec::as_slice);
        Needs { requires: vec![has(food, 1).into(), Atom::Sees { what: vec![mob.clone()] }.into()], consumes: IndexMap::new() }
    }
    fn cost(&self, action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        let Action::Herd { count, .. } = action else { return 0.0 };
        3.0 + *count as f64 * 0.5
    }
    fn apply(&self, action: &Action, s: &mut State, _know: &Knowledge) {
        let Action::Herd { mob, at, count, .. } = action else { return };
        herd_of(s, mob, *at).adults += count;
        // Those found by a search are counted as being around now.
        let there = herd_count(s, mob, *at, Some(Age::Grown));
        let around = s.animals.get(mob).copied().unwrap_or(0);
        s.animals.insert(mob.clone(), around.max(there));
    }
}

struct Breed;
impl Operator for Breed {
    fn propose(&self, need: &Atom, s: &State, know: &Knowledge) -> Vec<Action> {
        // Breeding makes young ones: no help when grown ones are wanted.
        let Atom::Creatures { mob, at, within, count, of } = need else { return Vec::new() };
        if *of == Some(Age::Grown) || !know.livestock.contains_key(mob) {
            return Vec::new();
        }
        let gap = count - herd_count(s, mob, *at, *of);
        if gap <= 0 {
            return Vec::new();
        }
        // As many pairs as wanted, or as many as the grown ones known of make: two of them breed
        // again later for the rest. Out of sight, more may be found: no limit then.
        let fewer = if s.visible.contains_key(mob) {
            let known = s.animals.get(mob).copied().unwrap_or(0).max(herd_count(s, mob, *at, Some(Age::Grown)));
            gap.min(known.div_euclid(2))
        } else {
            gap
        };
        let pairs: IndexSet<i64> = [gap, fewer].into_iter().collect();
        pairs.into_iter().filter(|n| *n > 0).map(|n| Action::Breed { mob: mob.clone(), at: *at, within: *within, pairs: n }).collect()
    }
    // Two grown ones per pair where they are to be bred, a ration each, and the bot there with them.
    fn needs(&self, action: &Action, _s: &State, know: &Knowledge) -> Needs {
        let Action::Breed { mob, at, within, pairs } = action else { return Needs::default() };
        let food = know.livestock.get(mob).map_or(&[][..], Vec::as_slice);
        Needs {
            requires: vec![
                has(food, pairs * 2).into(),
                Atom::Creatures { mob: mob.clone(), at: *at, within: *within, count: pairs * 2, of: Some(Age::Grown) }.into(),
                Atom::Near { to: Target::Pos(*at), within: *within }.into(),
            ],
            consumes: IndexMap::new(),
        }
    }
    // Dearer than leading animals that are already grown: the young take time to grow, and a pair rests between two breedings.
    fn cost(&self, action: &Action, _s: &State, _know: &Knowledge) -> f64 {
        let Action::Breed { pairs, .. } = action else { return 0.0 };
        6.0 + *pairs as f64
    }
    fn apply(&self, action: &Action, s: &mut State, know: &Knowledge) {
        let Action::Breed { mob, at, pairs, .. } = action else { return };
        herd_of(s, mob, *at).young += pairs;
        let mut left = pairs * 2;
        for food in know.livestock.get(mob).into_iter().flatten() {
            let used = left.min(count(s, food));
            add(s, food, -used);
            left -= used;
        }
    }
}

/** One operator per kind of action, in the order the planner asks them. */
const EVERY_OPERATOR: [&dyn Operator; 23] = [
    &Craft,
    &Mine,
    &Smelt,
    &Hunt,
    &Explore,
    &Prospect,
    &Place,
    &Put,
    &Collect,
    &Dig,
    &Move,
    &Give,
    &Store,
    &Take,
    &Use,
    &UseOnEntity,
    &Consume,
    &Surface,
    &Cross,
    &Fight,
    &Flee,
    &HerdOp,
    &Breed,
];

/** The operator of a kind of action. */
pub fn operator(op: Op) -> &'static dyn Operator {
    match op {
        Op::Craft => &Craft,
        Op::Mine => &Mine,
        Op::Smelt => &Smelt,
        Op::Hunt => &Hunt,
        Op::Explore => &Explore,
        Op::Prospect => &Prospect,
        Op::Place => &Place,
        Op::Put => &Put,
        Op::Collect => &Collect,
        Op::Dig => &Dig,
        Op::Move => &Move,
        Op::Give => &Give,
        Op::Store => &Store,
        Op::Take => &Take,
        Op::Use => &Use,
        Op::UseOnEntity => &UseOnEntity,
        Op::Consume => &Consume,
        Op::Surface => &Surface,
        Op::Cross => &Cross,
        Op::Fight => &Fight,
        Op::Flee => &Flee,
        Op::Herd => &HerdOp,
        Op::Breed => &Breed,
    }
}

/** The operator of an action: the action's own tag guarantees the match. */
pub fn operator_of(action: &Action) -> &'static dyn Operator {
    operator(action.op())
}

pub fn all_operators() -> &'static [&'static dyn Operator] {
    &EVERY_OPERATOR
}
