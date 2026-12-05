// What the engine knows of the game, read once from the game data.
use std::cell::RefCell;
use std::rc::Rc;

use indexmap::{IndexMap, IndexSet};
use vocab::crops::{kind_of, leaves_of, Crop, Ripe, Stage, CROPS};
use vocab::livestock::LIVESTOCK;
use vocab::scarce::SCARCE;
use vocab::GameData;

use crate::model::{BlockUse, Change, ChangedCell, Drop, EntityUse, Knowledge, LastsNear, Memo, Mob, Recipe, Shade, SownBack, UsedOn};

// What minecraft-data does not say: how tough the animals are.
const ANIMAL_HEALTH: &[(&str, i64)] = &[("cow", 10), ("mooshroom", 10), ("pig", 10), ("sheep", 8), ("chicken", 4), ("rabbit", 3)];
const DEFAULT_HEALTH: i64 = 10;

const WEAPONS: &[(&str, i64)] = &[
    ("wooden_sword", 4),
    ("stone_sword", 5),
    ("iron_sword", 6),
    ("diamond_sword", 7),
    ("netherite_sword", 8),
];

/** A log that still has its bark: `/^(?!stripped_).*_log$/`. */
fn is_plain_log(item: &str) -> bool {
    !item.starts_with("stripped_") && item.ends_with("_log")
}

/** What tells a fuel by its name, and how many items one of it smelts. */
type Fuel = (fn(&str) -> bool, f64);

// What the smelting skill accepts as fuel, with the number of items one unit smelts.
const FUELS: &[Fuel] = &[
    (|item| item == "coal" || item == "charcoal", 8.0),
    (|item| item.ends_with("_planks") || is_plain_log(item), 1.5),
];

// Where a miner goes for each ore. The deepslate variant of an ore is looked for at the same place.
// Rock itself is on the list: under grass and dirt it is reached by going down, not by walking around.
// Lava is there too: it lies in lakes at the bottom of the world, and is what obsidian is made from.
// Its level is the bottom itself: the gallery runs a few blocks above it (LEVEL_SLACK), where the lakes are.
// Ancient debris is the nether's: it lies at the height where it is most often found there (the prospector only goes for it in that world).
const DIG_LEVELS: &[(&str, i64)] = &[("stone", 40), ("deepslate", -10), ("lava", -60), ("ancient_debris", 15)];

// Drops the game data leaves out because they are a matter of luck.
fn chance_drops() -> Vec<(String, String)> {
    let mut drops = vec![("gravel".to_string(), "flint".to_string())];
    drops.extend(["short_grass", "fern", "tall_grass", "large_fern"].iter().map(|block| (block.to_string(), "wheat_seeds".to_string())));
    // A sapling now and then, in the leaves of its tree.
    drops.extend(CROPS.iter().filter(|crop| crop.becomes.is_some()).map(|crop| (leaves_of(crop), crop.seed.clone())));
    drops
}

const ORE_LEVELS: &[(&str, i64)] = &[
    ("coal_ore", 48),
    ("copper_ore", 44),
    ("iron_ore", 16),
    ("lapis_ore", 0),
    ("gold_ore", -16),
    ("redstone_ore", -56),
    ("diamond_ore", -52),
];

// What is worth eating, with how much of the hunger bar it fills. Raw chicken is left out: it poisons.
const FOODS: &[(&str, i64)] = &[
    ("cooked_beef", 8),
    ("cooked_porkchop", 8),
    ("cooked_mutton", 6),
    ("cooked_chicken", 6),
    ("cooked_rabbit", 5),
    ("bread", 5),
    ("baked_potato", 5),
    ("apple", 4),
    ("beef", 3),
    ("porkchop", 3),
    ("mutton", 2),
    ("rabbit", 3),
];

// What villagers pay an emerald for, at the usual price of the first trade of the profession that buys it (a farmer buys crops, a
// librarian paper...). The villager in front of the bot has the last word: the brick reads its offers, and says when it has none.
const EMERALD_FOR: &[(&str, i64)] = &[("wheat", 20), ("potato", 26), ("carrot", 22), ("beetroot", 15), ("paper", 24), ("coal", 15), ("rotten_flesh", 32), ("stick", 32), ("string", 20)];

/** The game data a knowledge was read from, by where it lives: what stands for the object itself, which the TypeScript keys a `WeakMap` with. */
type DataKey = (usize, usize, usize);

thread_local! {
    static CACHE: RefCell<Vec<(DataKey, Rc<Knowledge>)>> = const { RefCell::new(Vec::new()) };
}

/**
 * The knowledge read from a game data, worked out once for each. The TypeScript remembers it in a
 * `WeakMap` keyed by the data; here the data is told by where it lives (its address, and that of
 * its list of items): the game data is made once and kept for as long as the bot runs.
 */
pub fn knowledge_of(data: &dyn GameData) -> Rc<Knowledge> {
    let names = data.item_names();
    let key: DataKey = (data as *const dyn GameData as *const () as usize, names.as_ptr() as usize, names.len());
    if let Some(know) = CACHE.with(|cache| cache.borrow().iter().find(|(known, _)| *known == key).map(|(_, know)| know.clone())) {
        return know;
    }
    let know = Rc::new(build(data));
    CACHE.with(|cache| cache.borrow_mut().push((key, know.clone())));
    know
}

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|name| name.to_string()).collect()
}

fn counts(list: &[(&str, i64)]) -> IndexMap<String, i64> {
    list.iter().map(|(name, n)| (name.to_string(), *n)).collect()
}

/** A line of the table of brick 4 with only what every use has: the rest is written on the line itself. */
fn block_use(tools: Vec<String>, on: UsedOn, change: Option<(ChangedCell, &[&str])>, takes: &[(&str, i64)], gives: &[(&str, i64)]) -> BlockUse {
    BlockUse {
        tools,
        on,
        change: change.map(|(cell, into)| Change { cell, into: names(into) }),
        takes: counts(takes),
        gives: counts(gives),
        reveals: None,
        left_to_run: false,
        open: false,
        lasts_near: None,
    }
}

fn entity_use(tools: &[&str], on: &str, takes: &[(&str, i64)], gives: &[(&str, i64)], trade: bool) -> EntityUse {
    EntityUse { tools: names(tools), on: on.to_string(), takes: counts(takes), gives: counts(gives), trade }
}

fn build(data: &dyn GameData) -> Knowledge {
    let mut recipes: Vec<Recipe> = Vec::new();
    let mut drops: Vec<Drop> = Vec::new();
    let mut mob_drops: IndexMap<String, IndexMap<String, i64>> = IndexMap::new();
    let mut smelting: IndexMap<String, Vec<String>> = IndexMap::new();
    let mut fuels: IndexMap<String, f64> = IndexMap::new();
    let mut passable: IndexSet<String> = IndexSet::new();
    for item in data.item_names() {
        for recipe in data.recipes(item) {
            recipes.push(Recipe { item: item.clone(), count: recipe.result_count, ingredients: recipe.ingredients.clone(), table: recipe.needs_table });
        }
        for source in data.block_sources(item) {
            drops.push(Drop { block: source.block.clone(), item: item.clone(), tools: source.tools.clone() });
        }
        for source in data.mob_sources(item) {
            mob_drops.entry(source.mob.clone()).or_default().insert(item.clone(), source.r#yield);
        }
        let inputs = data.smelt_inputs(item);
        if !inputs.is_empty() {
            smelting.insert(item.clone(), inputs.to_vec());
        }
        if let Some((_, smelts)) = FUELS.iter().find(|(matches, _)| matches(item)) {
            fuels.insert(item.clone(), *smelts);
        }
        if data.is_block(item) && data.is_walk_through(item) {
            passable.insert(item.clone());
        }
    }
    for (block, item) in chance_drops() {
        if data.is_block(&block) && data.has_item(&item) {
            drops.push(Drop { block, item, tools: Vec::new() });
        }
    }
    // What grows is only worth breaking once ripe: the plant itself is no source of anything, a ripe one is.
    let grown: Vec<&Crop> = CROPS.iter().filter(|crop| data.is_block(&crop.block) && data.has_item(&crop.gives)).collect();
    drops.retain(|drop| !grown.iter().any(|crop| crop.block == drop.block || crop.sprout.as_deref() == Some(drop.block.as_str())));
    for crop in &grown {
        // A stem or a sapling is no source at any age: the fruit, the tree, are blocks of their own, which the game data already knows.
        if crop.ripe == Ripe::Other {
            continue;
        }
        drops.push(Drop { block: kind_of(crop, Stage::Ripe), item: crop.gives.clone(), tools: Vec::new() });
        // A ripe plant also gives back what it is sown with.
        if crop.seed != crop.gives && data.has_item(&crop.seed) {
            drops.push(Drop { block: kind_of(crop, Stage::Ripe), item: crop.seed.clone(), tools: Vec::new() });
        }
    }
    // Creatures that are not farm animals, and only met far from home.
    for rare in SCARCE.iter() {
        if rare.mob && data.has_item(&rare.item) {
            mob_drops.entry(rare.kind.clone()).or_default().insert(rare.item.clone(), 1);
        }
    }
    // Likewise for animals: a sheep leaves its wool. Only white is counted on: four sheep out of
    // five are white, and going after a rarer colour means killing the whole flock for it. Wool of
    // another colour that happens to drop is still used when there is enough of it.
    if data.has_item("white_wool") {
        mob_drops.entry("sheep".to_string()).or_default().insert("white_wool".to_string(), 1);
    }
    let mut mobs: IndexMap<String, Mob> = IndexMap::new();
    for (kind, dropped) in mob_drops {
        let health = ANIMAL_HEALTH
            .iter()
            .find(|(animal, _)| *animal == kind)
            .map(|(_, health)| *health)
            .or_else(|| SCARCE.iter().find(|rare| rare.kind == kind).and_then(|rare| rare.health))
            .unwrap_or(DEFAULT_HEALTH);
        mobs.insert(kind, Mob { health, drops: dropped });
    }
    let weapons: IndexMap<String, i64> = WEAPONS.iter().filter(|(item, _)| data.has_item(item)).map(|(item, damage)| (item.to_string(), *damage)).collect();
    let mut underground: IndexMap<String, i64> = IndexMap::new();
    for (ore, level) in ORE_LEVELS {
        for block in [ore.to_string(), format!("deepslate_{ore}")] {
            if data.is_block(&block) {
                underground.insert(block, *level);
            }
        }
    }
    for (block, level) in DIG_LEVELS {
        if data.is_block(block) {
            underground.insert(block.to_string(), *level);
        }
    }
    let hoes: Vec<String> = data.item_names().iter().filter(|item| item.ends_with("_hoe")).cloned().collect();
    let known = |entry: &BlockUse| entry.tools.iter().any(|tool| data.has_item(tool));
    let any = UsedOn::Any;
    let on = |blocks: &[&str]| UsedOn::Blocks(names(blocks));
    // Brick 4, line by line. A new use of an item on a block is a line here, not code.
    let every_use: Vec<BlockUse> = vec![
        BlockUse { open: true, lasts_near: Some(LastsNear { block: "water".to_string(), within: 4 }), ..block_use(hoes, on(&["dirt", "grass_block"]), Some((ChangedCell::Itself, &["farmland"])), &[], &[]) },
        block_use(names(&["flint_and_steel"]), any.clone(), Some((ChangedCell::Above, &["nether_portal", "fire"])), &[], &[]),
        block_use(names(&["water_bucket"]), any, Some((ChangedCell::Above, &["water"])), &[("water_bucket", 1)], &[("bucket", 1)]),
        block_use(names(&["bucket"]), on(&["water"]), None, &[("bucket", 1)], &[("water_bucket", 1)]),
        // Water over a lake of lava turns it into obsidian.
        BlockUse { reveals: Some("obsidian".to_string()), left_to_run: true, ..block_use(names(&["water_bucket"]), on(&["lava"]), None, &[("water_bucket", 1)], &[("bucket", 1)]) },
    ];
    let uses: Vec<BlockUse> = every_use.into_iter().filter(known).collect();
    // Brick 7, likewise.
    let every_entity_use: Vec<EntityUse> = vec![
        entity_use(&["shears"], "sheep", &[], &[("white_wool", 1)], false),
        entity_use(&["bucket"], "cow", &[("bucket", 1)], &[("milk_bucket", 1)], false),
    ];
    let sold = EMERALD_FOR.iter().map(|(item, many)| entity_use(&[item], "villager", &[(item, *many)], &[("emerald", 1)], true));
    let entity_uses: Vec<EntityUse> = every_entity_use.into_iter().chain(sold).filter(|entry| entry.tools.iter().any(|tool| data.has_item(tool)) && entry.gives.keys().all(|item| data.has_item(item))).collect();
    let placed_with: IndexMap<String, String> = grown.iter().map(|crop| (crop.block.clone(), crop.seed.clone())).collect();
    let grows_on: IndexMap<String, Vec<String>> = grown.iter().filter(|crop| !crop.ground.is_empty()).map(|crop| (crop.block.clone(), crop.ground.clone())).collect();
    let only_blocks = |blocks: &[String]| blocks.iter().filter(|block| data.is_block(block)).cloned().collect::<Vec<String>>();
    let hangs_on: IndexMap<String, Vec<String>> = grown.iter().filter_map(|crop| crop.beside.as_ref().map(|beside| (crop.block.clone(), only_blocks(beside)))).collect();
    let hangs_under: IndexMap<String, Vec<String>> = grown.iter().filter_map(|crop| crop.under.as_ref().map(|under| (crop.block.clone(), only_blocks(under)))).collect();
    let dim: IndexMap<String, Shade> = grown.iter().filter_map(|crop| crop.dim.as_ref().map(|dim| (crop.block.clone(), Shade { below: dim.below, unless: dim.unless.clone() }))).collect();
    let sown_back: IndexMap<String, SownBack> = grown
        .iter()
        .flat_map(|crop| {
            let count = crop.square.unwrap_or(1).pow(2);
            only_blocks(crop.becomes.as_deref().unwrap_or(&[])).into_iter().map(move |block| (block, SownBack { seed: crop.seed.clone(), count }))
        })
        .collect();
    let wet_beside: Vec<String> = grown.iter().filter(|crop| crop.wet_beside).map(|crop| crop.block.clone()).collect();
    let foods: IndexMap<String, i64> = FOODS.iter().filter(|(item, _)| data.has_item(item)).map(|(item, value)| (item.to_string(), *value)).collect();
    let livestock: IndexMap<String, Vec<String>> = LIVESTOCK
        .iter()
        .map(|kept| (kept.mob.clone(), kept.food.iter().filter(|food| data.has_item(food)).cloned().collect::<Vec<String>>()))
        .filter(|(_, food)| !food.is_empty())
        .collect();
    Knowledge {
        recipes,
        drops,
        mobs,
        weapons,
        smelting,
        uses,
        entity_uses,
        placed_with,
        grows_on,
        hangs_on,
        hangs_under,
        dim,
        sown_back,
        wet_beside,
        foods,
        fuels,
        underground,
        passable,
        livestock,
        memo: Memo::default(),
    }
}

// ---- lookups ---------------------------------------------------------------------

#[derive(Debug, Clone, Default)]
pub struct Index {
    /** Item -> the lines of `Knowledge::recipes` that make it. */
    pub recipes: IndexMap<String, Vec<usize>>,
    pub drops: IndexMap<String, Vec<Drop>>,
    /** Block -> the tools able to harvest it. */
    pub tools: IndexMap<String, Vec<String>>,
    /** Item -> the animals that drop it. */
    pub hunted: IndexMap<String, Vec<String>>,
}

/** The game has thousands of recipes: look them up by item instead of scanning them. */
pub fn index_of(know: &Knowledge) -> &Index {
    know.memo.index.get_or_init(|| {
        let mut index = Index::default();
        for (i, recipe) in know.recipes.iter().enumerate() {
            index.recipes.entry(recipe.item.clone()).or_default().push(i);
        }
        for drop in &know.drops {
            index.drops.entry(drop.item.clone()).or_default().push(drop.clone());
            index.tools.insert(drop.block.clone(), drop.tools.clone());
        }
        for (kind, mob) in &know.mobs {
            for item in mob.drops.keys() {
                index.hunted.entry(item.clone()).or_default().push(kind.clone());
            }
        }
        index
    })
}

/** Pickaxes that last: a wooden or golden one wears out long before a room is dug. */
pub fn sturdy_tools(tools: &[String]) -> Vec<String> {
    let sturdy: Vec<String> = tools.iter().filter(|tool| !(tool.starts_with("wooden_") || tool.starts_with("golden_"))).cloned().collect();
    if sturdy.is_empty() {
        tools.to_vec()
    } else {
        sturdy
    }
}
