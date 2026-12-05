// What grows. One line per crop: the block in the field, the age at which it is ripe, what
// it is sown with, what it gives, and the ground it needs. Everything about farming reads
// this table: what the engine knows, the field the bot lays out, the harvest, the rules.
//
// A crop that is ripe and one that is still growing are the same block in the game, at a
// different age. To the engine they are two kinds of thing to see, named after the block:
// "wheat:ripe" is something to harvest, "wheat:growing" something to leave alone.
use once_cell::sync::Lazy;

use crate::types::{literals, BlockName, ItemName};

literals! {
    Plot {
        Tilled => "tilled",
        Bank => "bank",
        Bed => "bed",
        Post => "post",
        Trellis => "trellis",
    }
}

/**
 * When a crop is ready: at a given `age` of the block, or, for a plant that grows as a stack
 * (sugar cane), any block of it that stands on another: the foot is left to grow back.
 * `Berries` for a vine that says itself when it bears some (glow berries).
 * `Other` for a plant that is never reaped itself: what is taken is another block, the fruit
 * beside a stem (see `bears`) or the tree a sapling turns into (see `becomes`).
 */
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ripe {
    Age(i64),
    Stacked,
    Other,
    Berries,
}

/** A plant that only holds out of the light: below that light level, unless it stands on one of those grounds. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Dim {
    pub below: i64,
    pub unless: Vec<BlockName>,
}

/**
 * A stem (melon, pumpkin): what it gives comes as a block of its own on the ground
 * beside it, and that block is taken like any other while the stem stays. `fruit` is that
 * block, `attached` what the stem turns into while a fruit hangs on it, `ground` what a
 * fruit can come out on. A field of it leaves every other row bare for the fruit.
 */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bears {
    pub fruit: BlockName,
    pub attached: BlockName,
    pub ground: Vec<BlockName>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Crop {
    pub block: BlockName,
    /** When it is ready (see `Ripe`). */
    pub ripe: Ripe,
    /** What it is sown with. */
    pub seed: ItemName,
    /** What a ripe one gives. */
    pub gives: ItemName,
    /** The ground it is sown on; empty when the bot does not know how to sow it. */
    pub ground: Vec<BlockName>,
    /** Set for a plant that hangs on the side of a block instead of standing on ground (cocoa, on a jungle log): the blocks it takes on. The first one is what a post is made of. */
    pub beside: Option<Vec<BlockName>>,
    /** Another name the game gives the plant: the block it is while freshly planted (a bamboo shoot), or the rest of a vine above its tip. */
    pub sprout: Option<BlockName>,
    /** What it turns into, when that is another block altogether (a sapling, into the logs of a tree): felled, it is sown back at its foot. */
    pub becomes: Option<Vec<BlockName>>,
    /** Room it needs to grow: one plant every so many cells each way (a sapling every third). */
    pub every: Option<i64>,
    /** Set when one alone never grows: it takes that many each way, side by side (a dark oak, two by two). `every` then counts from one such square to the next. */
    pub square: Option<i64>,
    /** Set when it only holds out of the light (a mushroom): below that light level, unless it stands on one of those grounds. */
    pub dim: Option<Dim>,
    /** True when nothing may stand right beside it (cactus): a field of it is a checkerboard. */
    pub apart: bool,
    /** Set for a plant that hangs under a block and grows downwards (glow berries): what a beam for it is made of, the first one brought in when there is none. */
    pub under: Option<Vec<BlockName>>,
    /** True when what it bears is picked by hand and the plant stays (glow berries): it is neither broken nor sown back. */
    pub picked: bool,
    /** True when it only takes with water right beside its ground: it cannot be sown before that water is there. */
    pub wet_beside: bool,
    /**
     * How a field of it is laid out, null when the bot does not know how to grow it:
     *   tilled  earth turned with a hoe, a block of water every nine (wheat)
     *   bank    rows on either side of a channel of water, on plain ground (sugar cane)
     *   bed     a floor of the ground it needs, and nothing else (nether wart on soul sand)
     *   post    posts of what it hangs on, two blocks tall, a plant on every side of each (cocoa)
     *   trellis a beam held up at one end, the plants hanging under it (glow berries)
     */
    pub plot: Option<Plot>,
    /** Set for a stem (melon, pumpkin): see `Bears`. */
    pub bears: Option<Bears>,
    /** True when it also grows by itself where anyone can come across it: then it is looked for by walking around. */
    pub wild: bool,
}

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|name| name.to_string()).collect()
}

/** The ground a melon or a pumpkin comes out on, beside its stem. The first one is what is brought in over rock. */
const FRUIT_GROUND: &[&str] = &["dirt", "grass_block", "coarse_dirt", "podzol", "rooted_dirt", "moss_block", "mud", "mycelium", "farmland"];

/** Plain earth, for what grows on it without tilling. The first one is what is brought in over rock. */
const EARTH: &[&str] = &["dirt", "grass_block", "coarse_dirt", "podzol", "rooted_dirt", "moss_block", "mud"];

/** A line of the table with only what every crop has: the rest is written on the line itself. */
fn crop(block: &str, ripe: Ripe, seed: &str, gives: &str, ground: &[&str], plot: Plot, wild: bool) -> Crop {
    Crop {
        block: block.to_string(),
        ripe,
        seed: seed.to_string(),
        gives: gives.to_string(),
        ground: names(ground),
        beside: None,
        sprout: None,
        becomes: None,
        every: None,
        square: None,
        dim: None,
        apart: false,
        under: None,
        picked: false,
        wet_beside: false,
        plot: Some(plot),
        bears: None,
        wild,
    }
}

/**
 * Trees. Nothing is reaped from a sapling: the tree it becomes is felled like any other, and it
 * is found again in the leaves.
 */
fn tree(wood: &str, every: i64, square: Option<i64>) -> Crop {
    let sapling = format!("{wood}_sapling");
    Crop { becomes: Some(vec![format!("{wood}_log")]), every: Some(every), square, ..crop(&sapling, Ripe::Other, &sapling, &sapling, EARTH, Plot::Bed, false) }
}

fn trees() -> Vec<Crop> {
    let mut all: Vec<Crop> = ["oak", "birch", "spruce", "jungle", "acacia", "cherry"].iter().map(|wood| tree(wood, 3, None)).collect();
    // The big ones only grow from four saplings in a square, and spread wider: three cells between two squares.
    all.extend(["dark_oak", "pale_oak"].iter().map(|wood| tree(wood, 5, Some(2))));
    all
}

pub static CROPS: Lazy<Vec<Crop>> = Lazy::new(|| {
    let mut crops = vec![
        crop("wheat", Ripe::Age(7), "wheat_seeds", "wheat", &["farmland"], Plot::Tilled, false),
        crop("carrots", Ripe::Age(7), "carrot", "carrot", &["farmland"], Plot::Tilled, false),
        crop("potatoes", Ripe::Age(7), "potato", "potato", &["farmland"], Plot::Tilled, false),
        crop("beetroots", Ripe::Age(3), "beetroot_seeds", "beetroot", &["farmland"], Plot::Tilled, false),
        crop("nether_wart", Ripe::Age(3), "nether_wart", "nether_wart", &["soul_sand"], Plot::Bed, false),
        // Stems: the fruit grows beside them, on bare ground. Pumpkins lie about in the open; melons only in jungles.
        Crop {
            bears: Some(Bears { fruit: "melon".into(), attached: "attached_melon_stem".into(), ground: names(FRUIT_GROUND) }),
            ..crop("melon_stem", Ripe::Other, "melon_seeds", "melon_slice", &["farmland"], Plot::Tilled, false)
        },
        Crop {
            bears: Some(Bears { fruit: "pumpkin".into(), attached: "attached_pumpkin_stem".into(), ground: names(FRUIT_GROUND) }),
            ..crop("pumpkin_stem", Ripe::Other, "pumpkin_seeds", "pumpkin", &["farmland"], Plot::Tilled, true)
        },
        // Stacks, like sugar cane, cut above the foot. Bamboo starts as a shoot; a cactus breaks with anything beside it.
        Crop { sprout: Some("bamboo_sapling".into()), ..crop("bamboo", Ripe::Stacked, "bamboo", "bamboo", EARTH, Plot::Bed, false) },
        Crop { apart: true, ..crop("cactus", Ripe::Stacked, "cactus", "cactus", &["sand", "red_sand"], Plot::Bed, true) },
        // A bush picked by taking it and sowing it back, like the plants of a field.
        crop("sweet_berry_bush", Ripe::Age(3), "sweet_berries", "sweet_berries", EARTH, Plot::Bed, true),
    ];
    crops.extend(trees());
    // On anything solid, out of the light. Taken as they are and not sown back: a colony spreads
    // by itself while it has room, no more than a handful to a patch, hence the gaps.
    crops.extend(["brown_mushroom", "red_mushroom"].iter().map(|block| Crop {
        dim: Some(Dim { below: 13, unless: names(&["mycelium", "podzol"]) }),
        every: Some(3),
        ..crop(block, Ripe::Age(0), block, block, &[], Plot::Bed, true)
    }));
    // Under a ceiling, growing down: the berries are picked off the vine, which stays. The game calls
    // the tip of the vine and the rest of it by two names.
    crops.push(Crop {
        sprout: Some("cave_vines_plant".into()),
        under: Some(names(&["cobblestone", "stone", "deepslate", "cobbled_deepslate", "dirt", "moss_block", "andesite", "diorite", "granite", "tuff"])),
        picked: true,
        ..crop("cave_vines", Ripe::Berries, "glow_berries", "glow_berries", &[], Plot::Trellis, false)
    });
    // On the side of a jungle tree, or of a jungle log stood up for it.
    crops.push(Crop {
        beside: Some(names(&["jungle_log", "jungle_wood", "stripped_jungle_log", "stripped_jungle_wood"])),
        ..crop("cocoa", Ripe::Age(2), "cocoa_beans", "cocoa_beans", &[], Plot::Post, false)
    });
    // Along rivers and lakes, and wherever it is planted with water right beside its ground: cut
    // above the foot, which grows back by itself. The first ground listed is what is brought in over rock.
    crops.push(Crop {
        wet_beside: true,
        ..crop(
            "sugar_cane",
            Ripe::Stacked,
            "sugar_cane",
            "sugar_cane",
            &["dirt", "grass_block", "coarse_dirt", "podzol", "rooted_dirt", "mud", "moss_block", "sand", "red_sand"],
            Plot::Bank,
            true,
        )
    });
    crops
});

/**
 * Is this cell part of a field: a plant of a crop stands in it, or tilled earth lies under it?
 * Then nothing but that crop's seed goes there. Plain ground under sugar cane does not say so
 * by itself: the cane standing on it does.
 */
pub fn in_a_field(cell: Option<&str>, ground: Option<&str>) -> bool {
    ground == Some("farmland")
        || cell.is_some_and(|cell| CROPS.iter().any(|crop| crop.block == cell || crop.bears.as_ref().is_some_and(|bears| bears.attached == cell) || crop.sprout.as_deref() == Some(cell)))
}

literals! {
    Stage {
        Ripe => "ripe",
        Growing => "growing",
    }
}

pub fn kind_of(crop: &Crop, stage: Stage) -> String {
    format!("{}:{}", crop.block, stage.as_str())
}

/** The crop and the stage a kind stands for; null for a plain block. */
pub fn crop_kind(kind: &str) -> Option<(&'static Crop, Stage)> {
    let mut parts = kind.split(':');
    let block = parts.next()?;
    let stage = Stage::parse(parts.next()?)?;
    let crop = CROPS.iter().find(|candidate| candidate.block == block)?;
    Some((crop, stage))
}

/** The leaves a sapling is found in: those of the tree it becomes. */
pub fn leaves_of(sapling: &Crop) -> BlockName {
    match sapling.seed.strip_suffix("_sapling") {
        Some(wood) => format!("{wood}_leaves"),
        None => sapling.seed.clone(),
    }
}

pub fn crop_of_block(block: &str) -> Option<&'static Crop> {
    CROPS.iter().find(|crop| crop.block == block || crop.sprout.as_deref() == Some(block))
}

/** What is said to grow, to the player: the fruit of a stem ("melon"), else what the plant gives. */
pub fn grown_as(crop: &Crop) -> &str {
    crop.bears.as_ref().map_or(&crop.gives, |bears| &bears.fruit)
}

/**
 * The word a field goes by, from the block sown in it: the one `crop_named` reads back. A field of
 * stems is "pumpkins" to everyone, and what the model reads is what it writes next.
 */
pub fn field_word(block: &str) -> String {
    match crop_of_block(block).and_then(|crop| crop.bears.as_ref()) {
        Some(bears) => format!("{}s", bears.fruit),
        None => block.to_string(),
    }
}

/** The four cells level with a cell, where what hangs on a side finds its hold: [dx, dz]. */
pub const SIDES: [(i64, i64); 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

/** The stem a block is the fruit of: a melon is a plain block to break, and yet it grows where it was sown. */
pub fn crop_bearing(block: &str) -> Option<&'static Crop> {
    CROPS.iter().find(|crop| crop.bears.as_ref().is_some_and(|bears| bears.fruit == block))
}

/** The crop a kind of thing to see comes down to: a plant at a stage ("wheat:ripe"), or the fruit of a stem ("melon"). */
pub fn crop_seen_as(kind: &str) -> Option<&'static Crop> {
    crop_kind(kind).map(|(crop, _)| crop).or_else(|| crop_bearing(kind))
}

/**
 * The crop a word designates, whether it names the plant, what it gives or what it is sown with: "carrot", "carrots", "wheat_seeds".
 * A fruit that is a block of its own only names its crop in the plural: "pumpkins" are grown, a "pumpkin" is a block to build with.
 */
pub fn crop_named(name: &str) -> Option<&'static Crop> {
    // trim().toLowerCase().replace(/[\s-]+/g, '_')
    let mut word = String::new();
    let mut in_gap = false;
    for letter in name.trim().to_lowercase().chars() {
        if letter.is_whitespace() || letter == '-' {
            if !in_gap {
                word.push('_');
            }
            in_gap = true;
        } else {
            word.push(letter);
            in_gap = false;
        }
    }
    CROPS.iter().find(|crop| {
        let words: Vec<String> = if crop.ripe == Ripe::Other {
            let mut words = vec![crop.block.clone(), crop.seed.clone()];
            if let Some(bears) = &crop.bears {
                words.push(format!("{}s", bears.fruit));
                if crop.gives != bears.fruit {
                    words.push(crop.gives.clone());
                }
            }
            words
        } else {
            vec![crop.block.clone(), crop.gives.clone(), crop.seed.clone(), format!("{}s", crop.gives), format!("{}es", crop.gives)]
        };
        words.contains(&word)
    })
}

/** What the game says of a plant: its age, whether it stands on another of its kind, whether it bears berries. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Plant {
    pub age: Option<i64>,
    pub on_its_own_kind: bool,
    pub berries: bool,
}

/** Ripe or growing, from what the game says of the block: its age, and whether it stands on another of its kind. */
pub fn stage_of(crop: &Crop, plant: &Plant) -> Stage {
    match crop.ripe {
        Ripe::Berries => {
            if plant.berries {
                Stage::Ripe
            } else {
                Stage::Growing
            }
        }
        Ripe::Other => Stage::Growing,
        Ripe::Stacked => {
            if plant.on_its_own_kind {
                Stage::Ripe
            } else {
                Stage::Growing
            }
        }
        Ripe::Age(ripe) => {
            if plant.age.unwrap_or(0) >= ripe {
                Stage::Ripe
            } else {
                Stage::Growing
            }
        }
    }
}
