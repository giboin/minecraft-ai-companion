// What is not found by looking around: it lies far away, in a place that has to be searched
// for (a village, a swamp), or somewhere the bot cannot go yet (the Nether). One line per
// kind of block or creature. The engine never goes after these on its own: asked for one, it
// says where it comes from and that a long search is not something it is good at, and waits
// to be told to go anyway ("search"). What cannot be reached at all is said so.
//
// A new rarity is a line here: where it is, and what stands in the way if anything. What the
// other dimensions alone hold is lists further down, a name each: without them the bot
// walks this world over looking for netherrack or a dragon egg. A rarity of another world than
// the bot's is out of reach until the player sends it there; once in that world it is an
// ordinary scarce thing (searched for when agreed to), the Nether being a place the bot can go to.
use once_cell::sync::Lazy;

use crate::types::ItemName;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Scarce {
    /** The block (or the crop at a stage) or the creature it comes from. */
    pub kind: String,
    pub item: ItemName,
    pub mob: bool,
    /** Where it is found, as said to the player. */
    pub r#where: String,
    /** The dimension it lies in; the overworld when left out. */
    pub world: Option<String>,
    /** Set when even a long search will not do: what the bot cannot do yet. */
    pub beyond: Option<String>,
    /** For a creature: how tough it is. */
    pub health: Option<i64>,
    /** Where to head for when nothing of it is in sight: the engine's own reading of `where`, which is only words. */
    pub habitat: Option<Habitat>,
}

/**
 * What a far search heads for before it spirals. Either may be left out; both are hints, never promises:
 * a search that finds neither goes on as a blind spiral.
 */
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Habitat {
    /** Words each found in a biome's name ("jungle" is also sparse_jungle and bamboo_jungle): the nearest biome with one is headed for. */
    pub biomes: Option<Vec<String>>,
    /** A structure the seed tools know (village, nether_fortress...), headed for only when the seed is known. */
    pub structure: Option<String>,
    /** A height to go down to once at the structure's column, for what only lives underground (a slime chunk's slimes, below 40). */
    pub below: Option<i64>,
}

const NO_END: &str = "I cannot get to the End yet";

/** A block of another world: itself, or what breaking one gives when that is not the block itself. */
#[derive(Clone, Copy)]
enum Block {
    Itself(&'static str),
    Gives(&'static str, &'static str),
}
use Block::{Gives, Itself};

/**
 * The blocks only the Nether has, in its ground. Written with what breaking one gives when that
 * is not the block itself. Left out: what this world has too, even seldom enough (magma, crying
 * obsidian, smooth basalt in geodes).
 */
const NETHER_BLOCKS: &[Block] = &[
    Itself("netherrack"),
    Gives("crimson_nylium", "netherrack"),
    Gives("warped_nylium", "netherrack"),
    Itself("soul_sand"),
    Itself("soul_soil"),
    Itself("basalt"),
    Itself("blackstone"),
    Gives("glowstone", "glowstone_dust"),
    Gives("nether_quartz_ore", "quartz"),
    Gives("nether_gold_ore", "gold_nugget"),
    Itself("ancient_debris"),
    Itself("crimson_stem"),
    Itself("warped_stem"),
    Itself("crimson_fungus"),
    Itself("warped_fungus"),
    Itself("crimson_roots"),
    Itself("warped_roots"),
    Itself("nether_sprouts"),
    Itself("weeping_vines"),
    Itself("twisting_vines"),
    Itself("nether_wart_block"),
    Itself("warped_wart_block"),
    Itself("shroomlight"),
];

/** What a fortress is built of: it is looked for by walking the Nether until one is in sight. */
const FORTRESS_BLOCKS: &[Block] = &[Itself("nether_bricks"), Itself("cracked_nether_bricks"), Itself("chiseled_nether_bricks"), Itself("nether_brick_fence"), Itself("nether_brick_stairs")];

/** And a bastion (blackstone itself is also the ground of the basalt deltas, so it stays above). */
const BASTION_BLOCKS: &[Block] = &[Itself("gilded_blackstone"), Itself("polished_blackstone_bricks"), Itself("cracked_polished_blackstone_bricks")];

/** Likewise for the End: its ground, what grows on it, and what its cities and ships are made of. */
const END_BLOCKS: &[Block] = &[
    Itself("end_stone"),
    Itself("dragon_egg"),
    Itself("chorus_plant"),
    Itself("chorus_flower"),
    Itself("end_stone_bricks"),
    Itself("purpur_block"),
    Itself("purpur_pillar"),
    Itself("purpur_stairs"),
    Itself("purpur_slab"),
    Itself("end_rod"),
    Itself("dragon_head"),
];

/** The biome of the Nether each of its blocks is found in, by a word of the biome's name; what is left out is everywhere there (netherrack, glowstone, ores). */
fn nether_biomes(kind: &str) -> Option<&'static [&'static str]> {
    match kind {
        "crimson_nylium" | "crimson_stem" | "crimson_fungus" | "crimson_roots" | "weeping_vines" | "nether_wart_block" => Some(&["crimson"]),
        "warped_nylium" | "warped_stem" | "warped_fungus" | "warped_roots" | "nether_sprouts" | "twisting_vines" | "warped_wart_block" => Some(&["warped"]),
        "soul_soil" | "soul_sand" => Some(&["soul_sand_valley"]),
        "basalt" | "blackstone" => Some(&["basalt_deltas"]),
        "shroomlight" => Some(&["crimson", "warped"]),
        _ => None,
    }
}

fn words(list: &[&str]) -> Vec<String> {
    list.iter().map(|word| word.to_string()).collect()
}

fn elsewhere(blocks: &[Block], r#where: &str, world: &str, beyond: Option<&str>, habitat: Option<&Habitat>) -> Vec<Scarce> {
    blocks
        .iter()
        .map(|block| {
            let (kind, item) = match *block {
                Itself(kind) => (kind, kind),
                Gives(kind, gives) => (kind, gives),
            };
            let biome = if world == "the_nether" { nether_biomes(kind) } else { None };
            let lives = habitat.cloned().or_else(|| biome.map(|biome| Habitat { biomes: Some(words(biome)), ..Habitat::default() }));
            Scarce { kind: kind.to_string(), item: item.to_string(), r#where: r#where.to_string(), world: Some(world.to_string()), beyond: beyond.map(str::to_string), habitat: lives, ..Scarce::default() }
        })
        .collect()
}

pub static SCARCE: Lazy<Vec<Scarce>> = Lazy::new(|| {
    let village = Habitat { structure: Some("village".to_string()), ..Habitat::default() };
    let jungle = Habitat { biomes: Some(words(&["jungle"])), ..Habitat::default() };
    let fortress = Habitat { structure: Some("nether_fortress".to_string()), ..Habitat::default() };
    let bastion = Habitat { structure: Some("bastion_remnant".to_string()), ..Habitat::default() };
    let line = |kind: &str, item: &str, r#where: &str, habitat: Option<&Habitat>| Scarce { kind: kind.to_string(), item: item.to_string(), r#where: r#where.to_string(), habitat: habitat.cloned(), ..Scarce::default() };
    let mut table = vec![
        line("carrots:ripe", "carrot", "the fields of a village", Some(&village)),
        line("potatoes:ripe", "potato", "the fields of a village", Some(&village)),
        line("beetroots:ripe", "beetroot", "the fields of a village", Some(&village)),
        line("melon", "melon_slice", "a jungle", Some(&jungle)),
        line("bamboo:ripe", "bamboo", "a jungle", Some(&jungle)),
        line("cave_vines:ripe", "glow_berries", "a lush cave, deep underground", None),
        line("cocoa:ripe", "cocoa_beans", "the trees of a jungle", Some(&jungle)),
        // The mountains' stone shows it high up, on the surface; it is not dug for.
        line("emerald_ore", "emerald", "the mountains, high up", Some(&Habitat { biomes: Some(words(&["windswept", "peaks", "slopes", "meadow", "grove", "mountains", "extreme_hills"])), ..Habitat::default() })),
        Scarce {
            mob: true,
            health: Some(16),
            ..line("slime", "slime_ball", "a swamp at night, or caves deep underground", Some(&Habitat { structure: Some("slime_chunk".to_string()), below: Some(30), biomes: Some(words(&["swamp"])) }))
        },
        Scarce { world: Some("the_nether".to_string()), ..line("nether_wart:ripe", "nether_wart", "a fortress in the Nether", Some(&fortress)) },
    ];
    table.extend(elsewhere(NETHER_BLOCKS, "the Nether", "the_nether", None, None));
    table.extend(elsewhere(FORTRESS_BLOCKS, "a fortress in the Nether", "the_nether", None, Some(&fortress)));
    table.extend(elsewhere(BASTION_BLOCKS, "a bastion in the Nether", "the_nether", None, Some(&bastion)));
    table.extend(elsewhere(END_BLOCKS, "the End", "the_end", Some(NO_END), None));
    table
});

/**
 * The heights a biome is read at, by the seed and by the loaded chunks alike. The terrain is part of the climate since 1.18, so
 * a peak is only a peak high up and the other biomes are read at the ground: the first of the two to match is the answer.
 */
pub const BIOME_HEIGHTS: [i64; 2] = [64, 140];
/** The nether's biomes do not change with the height the way the overworld's do: one reading is enough. */
pub const NETHER_HEIGHTS: [i64; 1] = [64];

/** The habitat of what a search looks for: the first of the kinds that has one. */
pub fn habitat_of<S: AsRef<str>>(kinds: &[S]) -> Option<&'static Habitat> {
    kinds.iter().find_map(|kind| scarce_kind(kind.as_ref()).and_then(|rare| rare.habitat.as_ref()))
}

/** Does a biome name hold one of the words of a habitat ("minecraft:" and capitals ignored)? */
pub fn in_biome<S: AsRef<str>>(biome: Option<&str>, words: &[S]) -> bool {
    biome.is_some_and(|biome| {
        let biome = biome.to_lowercase();
        words.iter().any(|word| biome.contains(word.as_ref()))
    })
}

pub fn scarce_kind(kind: &str) -> Option<&'static Scarce> {
    SCARCE.iter().find(|entry| entry.kind == kind)
}

/** How many exploration hops a search that was agreed to may take, against a dozen for an ordinary look around. */
pub const FAR_HOPS: i64 = 60;

fn world_name(world: &str) -> &str {
    match world {
        "overworld" => "the overworld",
        "the_nether" => "the Nether",
        "the_end" => "the End",
        other => other,
    }
}

/**
 * What keeps the bot from getting this where it is, or `None` when a search can be made.
 * Another world than its own is out of reach until a portal is crossed, and the player is the one
 * who sends it through.
 */
pub fn why_beyond(rare: &Scarce, dimension: &str) -> Option<String> {
    if let Some(beyond) = rare.beyond.as_deref().filter(|beyond| !beyond.is_empty()) {
        return Some(beyond.to_string());
    }
    let lies = rare.world.as_deref().unwrap_or("overworld");
    if lies == dimension {
        return None;
    }
    Some(format!("I am in {}, not {}, and I only cross a portal when the player asks me to", world_name(dimension), world_name(lies)))
}

// `scarce.ts` has no test file of its own: the answers below were read off the TypeScript, run in Node.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_is_that_of_the_typescript() {
        assert_eq!(SCARCE.len(), 52);
        let slime = scarce_kind("slime").expect("a line");
        assert!(slime.mob && slime.health == Some(16) && slime.world.is_none());
        assert_eq!(slime.habitat, Some(Habitat { biomes: Some(vec!["swamp".to_string()]), structure: Some("slime_chunk".to_string()), below: Some(30) }));
        assert_eq!(scarce_kind("glowstone").map(|rare| (rare.item.as_str(), rare.habitat.is_none())), Some(("glowstone_dust", true)));
        assert_eq!(scarce_kind("shroomlight").and_then(|rare| rare.habitat.clone()).and_then(|habitat| habitat.biomes), Some(vec!["crimson".to_string(), "warped".to_string()]));
        assert_eq!(scarce_kind("nether_bricks").and_then(|rare| rare.habitat.clone()).and_then(|habitat| habitat.structure), Some("nether_fortress".to_string()));
        assert_eq!(scarce_kind("end_stone").and_then(|rare| rare.beyond.clone()), Some("I cannot get to the End yet".to_string()));
        assert_eq!(scarce_kind("cave_vines:ripe").map(|rare| rare.habitat.is_none()), Some(true));
        assert!(scarce_kind("stone").is_none());
    }

    #[test]
    fn a_habitat_a_biome_and_what_is_out_of_reach() {
        assert_eq!(habitat_of(&["stone", "cave_vines:ripe", "melon"]).and_then(|habitat| habitat.biomes.clone()), Some(vec!["jungle".to_string()]));
        assert_eq!(habitat_of(&["stone"]), None);
        assert!(in_biome(Some("minecraft:Bamboo_Jungle"), &["jungle"]));
        assert!(!in_biome(Some("plains"), &["jungle"]));
        assert!(!in_biome(None, &["jungle"]));
        let wart = scarce_kind("nether_wart:ripe").expect("a line");
        assert_eq!(why_beyond(wart, "the_nether"), None);
        assert_eq!(why_beyond(wart, "overworld").as_deref(), Some("I am in the overworld, not the Nether, and I only cross a portal when the player asks me to"));
        assert_eq!(why_beyond(scarce_kind("melon").expect("a line"), "somewhere").as_deref(), Some("I am in somewhere, not the overworld, and I only cross a portal when the player asks me to"));
        assert_eq!(why_beyond(scarce_kind("end_rod").expect("a line"), "the_end").as_deref(), Some("I cannot get to the End yet"));
    }
}
