use indexmap::IndexMap;

use crate::js;
use crate::types::{literals, GameData, ItemName};

/** What a free-form name designates: the item(s), or the closest names when it designates none. `{ ok: true, items }` or `{ ok: false, suggestions }` in TypeScript. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ItemResolution {
    Found { items: Vec<ItemName> },
    Unknown { suggestions: Vec<ItemName> },
}

impl ItemResolution {
    /** The `ok` of TypeScript. */
    pub fn ok(&self) -> bool {
        matches!(self, ItemResolution::Found { .. })
    }

    /** The items designated, `None` when the name designates none. */
    pub fn items(&self) -> Option<&[ItemName]> {
        match self {
            ItemResolution::Found { items } => Some(items),
            ItemResolution::Unknown { .. } => None,
        }
    }

    /** The items, or the suggestions as the error. */
    pub fn into_result(self) -> Result<Vec<ItemName>, Vec<ItemName>> {
        match self {
            ItemResolution::Found { items } => Ok(items),
            ItemResolution::Unknown { suggestions } => Err(suggestions),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Group {
    Logs,
    Planks,
    Meat,
}

/** `[a-z_]+` and then this ending, to the end of the name. */
fn ends_a_name(name: &str, ending: &str) -> bool {
    name.strip_suffix(ending).is_some_and(|start| !start.is_empty() && start.chars().all(|letter| letter.is_ascii_lowercase() || letter == '_'))
}

/** The patterns of TypeScript (`GROUP_PATTERNS`), written out: the first has a look-ahead, which the `regex` crate has not. */
fn in_group(group: Group, name: &str) -> bool {
    match group {
        // /^(?!stripped_)[a-z_]+_log$/
        Group::Logs => !name.starts_with("stripped_") && ends_a_name(name, "_log"),
        // /^[a-z_]+_planks$/
        Group::Planks => ends_a_name(name, "_planks"),
        // Raw meat of the animals the bot hunts.
        Group::Meat => matches!(name, "beef" | "porkchop" | "mutton" | "chicken" | "rabbit"),
    }
}

// Free-form words a player or a model uses for something that is not an item id.
fn group_alias(name: &str) -> Option<Group> {
    match name {
        "wood" | "log" | "logs" | "tree" | "trees" | "lumber" => Some(Group::Logs),
        "plank" | "planks" => Some(Group::Planks),
        "meat" | "food" | "viande" | "nourriture" => Some(Group::Meat),
        _ => None,
    }
}

fn item_alias(name: &str) -> Option<&'static str> {
    match name {
        // In survival "stone" means what you get by mining it.
        "stone" | "cobble" => Some("cobblestone"),
        "workbench" | "table" => Some("crafting_table"),
        "pickaxe" => Some("wooden_pickaxe"),
        // Names from older versions and everyday speech.
        "raw_beef" => Some("beef"),
        "raw_porkchop" | "raw_pork" | "pork" => Some("porkchop"),
        "raw_mutton" => Some("mutton"),
        "raw_chicken" => Some("chicken"),
        "raw_rabbit" => Some("rabbit"),
        "steak" => Some("cooked_beef"),
        _ => None,
    }
}

/** The groups in the order TypeScript goes through them (`Object.values`). */
const GROUPS: [Group; 3] = [Group::Logs, Group::Planks, Group::Meat];

// TypeScript keeps the groups and the families of a game data in a `WeakMap`. Here they are
// worked out when asked: a pass over the names of the items, asked when a turn is checked and
// never by the planner.
fn group(group: Group, data: &dyn GameData) -> Vec<ItemName> {
    data.item_names().iter().filter(|name| in_group(group, name)).cloned().collect()
}

// ---- families -------------------------------------------------------------------
// Things that only differ by their colour or by the wood they are made of: beds, wool,
// fences, doors... Named without the colour or the wood ("bed", "fence"), they mean any of
// them, which leaves the choice to whoever knows what is at hand. Worked out from the game
// data, so a new colour or a new wood needs nothing here.

const COLOURS: [&str; 16] = ["white", "light_gray", "gray", "black", "brown", "red", "orange", "yellow", "lime", "green", "cyan", "light_blue", "blue", "purple", "magenta", "pink"];
const WOODS: [&str; 12] = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "bamboo", "crimson", "warped"];
/** A handful of look-alikes is not a family: red and brown mushrooms are two things, not one in two colours. */
const MIN_COLOURS: usize = 8;
const MIN_WOODS: usize = 5;

literals! {
    FamilyKind {
        Colour => "colour",
        Wood => "wood",
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Family {
    pub name: String,
    pub kind: FamilyKind,
    /** Colour or wood -> the item, in the order of the game data. */
    pub members: IndexMap<String, ItemName>,
}

pub fn families(data: &dyn GameData) -> IndexMap<String, Family> {
    let mut found: IndexMap<(FamilyKind, String), IndexMap<String, ItemName>> = IndexMap::new();
    let mut sort = |kind: FamilyKind, prefixes: &[&str]| {
        // Longest first: "light_blue_wool" is light blue, not blue; "dark_oak_door" is dark oak.
        let mut ordered = prefixes.to_vec();
        ordered.sort_by_key(|prefix| std::cmp::Reverse(prefix.len()));
        for item in data.item_names() {
            let Some((prefix, name)) = ordered.iter().find_map(|candidate| item.strip_prefix(candidate).and_then(|rest| rest.strip_prefix('_')).map(|name| (*candidate, name))) else {
                continue;
            };
            // A name that is an item of its own stays that item: "terracotta" is the plain one.
            if data.has_item(name) {
                continue;
            }
            found.entry((kind, name.to_string())).or_default().insert(prefix.to_string(), item.clone());
        }
    };
    sort(FamilyKind::Colour, &COLOURS);
    sort(FamilyKind::Wood, &WOODS);
    let mut result: IndexMap<String, Family> = IndexMap::new();
    for ((kind, name), members) in found {
        if members.len() < (if kind == FamilyKind::Colour { MIN_COLOURS } else { MIN_WOODS }) || result.contains_key(&name) {
            continue;
        }
        result.insert(name.clone(), Family { name, kind, members });
    }
    result
}

/** `name.replace(/s$/, '')` and the like: the name without this ending, or as it is. */
fn without_ending<'a>(name: &'a str, ending: &str) -> &'a str {
    name.strip_suffix(ending).unwrap_or(name)
}

/** The family a name designates ("bed", "fences"), `None` when it is not one. */
pub fn family_named(raw: &str, data: &dyn GameData) -> Option<Family> {
    let name = normalize(raw);
    let mut all = families(data);
    let found = [name.as_str(), without_ending(&name, "s"), without_ending(&name, "es")].into_iter().find_map(|name| all.shift_remove(name));
    found
}

/** Interchangeable variants of an item (all logs, all planks), or the item alone. */
pub fn variants_of(item: &str, data: &dyn GameData) -> Vec<ItemName> {
    for kind in GROUPS {
        let members = group(kind, data);
        if members.iter().any(|member| member == item) {
            return members;
        }
    }
    vec![item.to_string()]
}

fn normalize(raw: &str) -> String {
    // trim().toLowerCase().replace(/^minecraft:/, '').replace(/[\s-]+/g, '_'): a gap is only ever made
    // of spaces and dashes, so that taking the prefix off before or after it is closed is the same.
    let word = js::one_word(raw);
    match word.strip_prefix("minecraft:") {
        Some(rest) => rest.to_string(),
        None => word,
    }
}

/** Counted as JavaScript counts a string: in UTF-16 code units. */
fn edit_distance(a: &[u16], b: &[u16]) -> i64 {
    let mut previous: Vec<i64> = (0..=b.len() as i64).collect();
    for i in 1..=a.len() {
        let mut current = vec![i as i64; b.len() + 1];
        for j in 1..=b.len() {
            let substitution = previous[j - 1] + i64::from(a[i - 1] != b[j - 1]);
            current[j] = (previous[j] + 1).min(current[j - 1] + 1).min(substitution);
        }
        previous = current;
    }
    previous[b.len()]
}

/** Closest item names, for an error message. Never used to pick an item silently. `max` is 3 when TypeScript leaves it out. */
pub fn suggest_items(raw: &str, data: &dyn GameData, max: usize) -> Vec<ItemName> {
    let name = normalize(raw);
    let units: Vec<u16> = name.encode_utf16().collect();
    let within = 3.max(units.len() as i64 / 3);
    let mut scored: Vec<(&ItemName, i64)> = data
        .item_names()
        .iter()
        .map(|candidate| {
            let contains = candidate.contains(&name) || name.contains(candidate.as_str());
            // A whole word of the name comes first, however long the rest: "milk" is "milk_bucket", not "mud".
            if candidate.split('_').any(|word| word == name) {
                return (candidate, -1);
            }
            let candidate_units: Vec<u16> = candidate.encode_utf16().collect();
            (candidate, edit_distance(&units, &candidate_units) - if contains { 3 } else { 0 })
        })
        .filter(|(_, score)| *score <= within)
        .collect();
    scored.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| js::length(a.0).cmp(&js::length(b.0))));
    scored.into_iter().take(max).map(|(candidate, _)| candidate.clone()).collect()
}

/** Turn a free-form name into the game item(s) it designates. */
pub fn resolve_item(raw: &str, data: &dyn GameData) -> ItemResolution {
    let name = normalize(raw);
    let found = |items: Vec<ItemName>| ItemResolution::Found { items };
    if let Some(kind) = group_alias(&name) {
        return found(group(kind, data));
    }
    if let Some(alias) = item_alias(&name).filter(|alias| data.has_item(alias)) {
        return found(vec![alias.to_string()]);
    }
    if data.has_item(&name) {
        return found(vec![name]);
    }
    // "sticks" -> "stick", "torches" -> "torch"
    for singular in [without_ending(&name, "s"), without_ending(&name, "es")] {
        if singular != name && data.has_item(singular) {
            return found(vec![singular.to_string()]);
        }
    }
    // "bed", "fence": any colour, any wood.
    if let Some(family) = family_named(&name, data) {
        return found(family.members.into_values().collect());
    }
    ItemResolution::Unknown { suggestions: suggest_items(&name, data, 3) }
}

// `items.test.ts` holds one test, ported under its name; the other answers below were read off the
// TypeScript, run in Node against `createGameData('1.21.1')`.
#[cfg(all(test, feature = "fixture"))]
mod tests {
    use super::*;
    use crate::game_data::fixture;

    fn found(raw: &str) -> Vec<ItemName> {
        resolve_item(raw, fixture()).into_result().unwrap_or_else(|suggestions| panic!("{raw}: unknown, {suggestions:?}"))
    }

    fn unknown(raw: &str) -> Vec<ItemName> {
        resolve_item(raw, fixture()).into_result().expect_err(raw)
    }

    #[test]
    fn a_name_is_resolved_as_the_typescript_resolves_it() {
        assert_eq!(found("wood"), ["oak_log", "spruce_log", "birch_log", "jungle_log", "acacia_log", "cherry_log", "dark_oak_log", "mangrove_log"]);
        assert_eq!(found("Oak Log"), ["oak_log"]);
        assert_eq!(found("minecraft:stone"), ["cobblestone"]);
        assert_eq!(found("sticks"), ["stick"]);
        assert_eq!(found("torches"), ["torch"]);
        assert_eq!(found("raw pork"), ["porkchop"]);
        assert_eq!(found("steak"), ["cooked_beef"]);
        assert_eq!(found("pickaxe"), ["wooden_pickaxe"]);
        assert_eq!(found("glass"), ["glass"]);
        assert_eq!(found("terracotta"), ["terracotta"]);
        assert_eq!(found("candle"), ["candle"]);
        assert_eq!(found("food"), ["porkchop", "beef", "chicken", "rabbit", "mutton"]);
        assert_eq!(found("planks").len(), 11);
        assert_eq!(found("bed"), ["white_bed", "orange_bed", "magenta_bed", "light_blue_bed", "yellow_bed", "lime_bed", "pink_bed", "gray_bed", "light_gray_bed", "cyan_bed", "purple_bed", "blue_bed", "brown_bed", "green_bed", "red_bed", "black_bed"]);
        assert_eq!(found("fences"), ["oak_fence", "spruce_fence", "birch_fence", "jungle_fence", "acacia_fence", "cherry_fence", "dark_oak_fence", "mangrove_fence", "bamboo_fence", "crimson_fence", "warped_fence"]);
        assert_eq!(found("boat"), ["oak_boat", "spruce_boat", "birch_boat", "jungle_boat", "acacia_boat", "cherry_boat", "dark_oak_boat", "mangrove_boat"]);
        assert_eq!(found("hanging-sign")[0], "oak_hanging_sign");
        assert_eq!(found("buttons").len(), 11);
    }

    /** `items.test.ts`. */
    #[test]
    fn a_word_every_object_answers_to_is_an_item_nobody_knows() {
        // The tables these names are looked up in are objects in the TypeScript, which inherit "constructor" and "__proto__".
        for word in ["constructor", "Constructor", "__proto__"] {
            assert!(unknown(word).is_empty(), "{word}");
            let data = fixture();
            assert_eq!((data.has_item(word), data.is_block(word), data.is_walk_through(word), data.stack_size(word), data.smelt_inputs(word).len()), (false, false, false, 64, 0), "{word}");
        }
    }

    #[test]
    fn a_name_that_is_none_gets_the_suggestions_of_the_typescript() {
        assert_eq!(unknown("dimond"), ["diamond"]);
        assert_eq!(unknown("milk"), ["milk_bucket", "air", "mud"]);
        assert_eq!(unknown("épée"), ["ice", "vine", "bone"]);
        assert_eq!(unknown(""), ["air", "mud", "ice"]);
        assert!(unknown("xyzzyqq").is_empty());
        assert_eq!(suggest_items("iron pick", fixture(), 5), ["iron_pickaxe", "iron_block"]);
        assert!(suggest_items("épée en fer", fixture(), 3).is_empty());
        assert_eq!(suggest_items("cobble", fixture(), 6), ["cobblestone", "coal", "cobweb", "cookie", "candle"]);
    }

    #[test]
    fn the_families_are_those_of_the_typescript() {
        let all = families(fixture());
        let names: Vec<&str> = all.keys().map(String::as_str).collect();
        assert_eq!(
            names,
            [
                "wool", "carpet", "stained_glass", "stained_glass_pane", "glazed_terracotta", "concrete", "concrete_powder", "dye", "bed", "banner", "planks", "sapling", "log", "wood", "leaves", "slab", "fence", "stairs", "button",
                "pressure_plate", "door", "trapdoor", "fence_gate", "boat", "chest_boat", "sign", "hanging_sign"
            ]
        );
        assert_eq!(all["bed"].kind, FamilyKind::Colour);
        assert_eq!(all["door"].kind, FamilyKind::Wood);
        let woods: Vec<&str> = all["door"].members.keys().map(String::as_str).collect();
        assert_eq!(woods, ["oak", "spruce", "birch", "jungle", "acacia", "cherry", "dark_oak", "mangrove", "bamboo", "crimson", "warped"]);
        assert_eq!(all["bed"].members.get_index(3), Some((&"light_blue".to_string(), &"light_blue_bed".to_string())));
        assert_eq!(family_named("Beds", fixture()).map(|family| family.name), Some("bed".to_string()));
        assert_eq!(family_named("fences", fixture()).map(|family| family.name), Some("fence".to_string()));
        assert_eq!(family_named("glass", fixture()), None);
    }

    #[test]
    fn the_variants_are_those_of_the_typescript() {
        assert_eq!(variants_of("oak_log", fixture()), ["oak_log", "spruce_log", "birch_log", "jungle_log", "acacia_log", "cherry_log", "dark_oak_log", "mangrove_log"]);
        assert_eq!(variants_of("beef", fixture()), ["porkchop", "beef", "chicken", "rabbit", "mutton"]);
        assert_eq!(variants_of("stick", fixture()), ["stick"]);
    }
}
