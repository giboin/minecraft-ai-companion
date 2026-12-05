// What can be worked out of the world's seed, and the port the companion asks it through. The
// seed is never read from the game (a server does not tell it to a client): the player gives it,
// in the interface, and turns the option on. Without it, nothing here is asked.
//
// Slime chunks are worked out here, exactly, as the game does. The structures (villages,
// fortresses...) need the biomes, which only the world generator of the game can tell: they come
// from a module of their own (structures.rs) that plugs into the same port.
use std::rc::Rc;

use indexmap::IndexMap;
use vocab::js::{hypot, round};
use vocab::scarce::{BIOME_HEIGHTS, NETHER_HEIGHTS};
use vocab::{Column, Seed, SeedSpot};

use crate::structures::Structures;

const MASK_48: i64 = (1 << 48) - 1;
const MULTIPLIER: i64 = 0x5deece66d;

/** java.util.Random, the generator the game seeds its chunks with: 48 bits, linear congruential. */
pub struct JavaRandom {
    state: i64,
}

impl JavaRandom {
    pub fn new(seed: i64) -> JavaRandom {
        JavaRandom { state: (seed ^ MULTIPLIER) & MASK_48 }
    }

    fn next(&mut self, bits: u32) -> i32 {
        self.state = (self.state.wrapping_mul(MULTIPLIER).wrapping_add(0xb)) & MASK_48;
        (self.state >> (48 - bits)) as i32
    }

    /** Without a bound: any int, as the 32 bits the generator gives. */
    pub fn next_int(&mut self) -> i32 {
        self.next(32)
    }

    // Written as Java writes it: a power of two is its own lowest bit.
    #[allow(clippy::manual_isolate_lowest_one)]
    pub fn next_int_below(&mut self, bound: i32) -> i32 {
        if (bound & bound.wrapping_neg()) == bound {
            return ((i64::from(bound) * i64::from(self.next(31))) >> 31) as i32;
        }
        loop {
            let bits = i64::from(self.next(31));
            let value = bits % i64::from(bound);
            // The draws that would favour the small values are thrown away, as the game does.
            if bits - value + (i64::from(bound) - 1) < (1 << 31) {
                return value as i32;
            }
        }
    }
}

/** java.lang.String.hashCode: what a seed typed as words (not a number) is turned into. */
pub fn string_hash(text: &str) -> i32 {
    text.encode_utf16().fold(0i32, |hash, unit| hash.wrapping_mul(31).wrapping_add(i32::from(unit)))
}

/** The seed a player typed: a whole number as it is, anything else as the game takes it, by its hash. None when nothing was typed. */
pub fn parse_seed(text: &str) -> Option<i64> {
    let typed = vocab::js::trim(text);
    if typed.is_empty() {
        return None;
    }
    let digits = typed.strip_prefix('-').unwrap_or(typed);
    if !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_digit()) {
        // A number of any length, kept to its 64 low bits as the game keeps it.
        let magnitude = digits.bytes().fold(0i64, |value, digit| value.wrapping_mul(10).wrapping_add(i64::from(digit - b'0')));
        return Some(if typed.starts_with('-') { magnitude.wrapping_neg() } else { magnitude });
    }
    Some(i64::from(string_hash(typed)))
}

/** Is this chunk one where slimes spawn underground (below height 40)? One chunk in ten, by the game's own draw. */
pub fn is_slime_chunk(seed: i64, chunk_x: i32, chunk_z: i32) -> bool {
    // The products wrap at 32 bits where the game has them as ints, and the third widens to 64 first.
    let sum = seed
        .wrapping_add(i64::from(chunk_x.wrapping_mul(chunk_x).wrapping_mul(0x4c1906)))
        .wrapping_add(i64::from(chunk_x.wrapping_mul(0x5ac0db)))
        .wrapping_add(i64::from(chunk_z.wrapping_mul(chunk_z)).wrapping_mul(0x4307a7))
        .wrapping_add(i64::from(chunk_z.wrapping_mul(0x5f24f)));
    JavaRandom::new(sum ^ 0x3ad8025f).next_int_below(10) == 0
}

const COMPASS: [&str; 8] = ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"];

/** Which way to go for a spot, as a player says it: north is towards smaller z, east towards larger x. */
pub fn compass(dx: f64, dz: f64) -> &'static str {
    // atan2 turns clockwise from east when z grows to the south: eight sectors of 45 degrees, centred on the points.
    let sector = round(dz.atan2(dx) / (std::f64::consts::PI / 4.0)) as i64;
    COMPASS[sector.rem_euclid(8) as usize]
}

/** How far from the bot the seed is asked: more than a player walks to, less than the border of the world. */
pub const LOCATE_RADIUS: f64 = 6000.0;

const CHUNK: i64 = 16;

/// A spot on the plane that need not be on a block: the nether's eighth of an overworld one.
#[derive(Debug, Clone, Copy)]
struct Spot {
    x: f64,
    z: f64,
}

impl From<Column> for Spot {
    fn from(column: Column) -> Spot {
        Spot { x: column.x as f64, z: column.z as f64 }
    }
}

/**
 * The slime chunk nearest to a spot, looked for ring by ring around the chunk it is in, up to
 * `radius` blocks. Its middle, at ground level: the spot a bot walks to and digs down from.
 */
pub fn nearest_slime_chunk(seed: i64, near: Column, radius: f64) -> Option<SeedSpot> {
    let centre = Column { x: near.x.div_euclid(CHUNK), z: near.z.div_euclid(CHUNK) };
    let rings = (radius / CHUNK as f64).ceil() as i64;
    let mut best: Option<SeedSpot> = None;
    for ring in 0..=rings {
        // A chunk of this ring is at least (ring - 1) chunks away, whatever the spot's place in its own chunk: no need to look on.
        if best.as_ref().is_some_and(|best| (ring - 1) * CHUNK >= best.away) {
            break;
        }
        for dx in -ring..=ring {
            for dz in -ring..=ring {
                if dx.abs().max(dz.abs()) != ring {
                    continue;
                }
                let (chunk_x, chunk_z) = (centre.x + dx, centre.z + dz);
                if !is_slime_chunk(seed, chunk_x as i32, chunk_z as i32) {
                    continue;
                }
                let x = chunk_x * CHUNK + CHUNK / 2;
                let z = chunk_z * CHUNK + CHUNK / 2;
                let away = hypot(&[(x - near.x) as f64, (z - near.z) as f64]);
                // Compared with the rounded distance of the best so far, as the TypeScript does.
                if away <= radius && best.as_ref().is_none_or(|best| away < best.away as f64) {
                    best = Some(SeedSpot { kind: "slime_chunk".into(), x, z, dimension: "overworld".into(), y: None, estimate: None, away: round(away) as i64 });
                }
            }
        }
    }
    best
}

/** Between two samples of the biomes: a biome is far wider than this, a ring of samples cannot step over one. */
const BIOME_STEP: i64 = 48;
/** How far a biome is looked for: each sample costs the world generator some noise, and rings of them add up. */
pub const BIOME_RADIUS: f64 = 3000.0;

/**
 * The nearest biome whose name holds one of the words, looked for ring by ring round a spot on a grid of `BIOME_STEP`
 * blocks, up to `radius`. A ring is looked at whole, so the spot given is the nearest of its ring, and the next
 * rings are not looked at.
 */
pub fn nearest_biome(biome_at: &dyn Fn(i64, i64, i64) -> Option<String>, words: &[String], near: Column, radius: f64, dimension: &str) -> Option<SeedSpot> {
    let wanted: Vec<String> = words.iter().map(|word| word.to_lowercase()).collect();
    let heights: &[i64] = if dimension == "overworld" { &BIOME_HEIGHTS } else { &NETHER_HEIGHTS };
    let matches = |x: i64, z: i64| -> Option<String> {
        heights.iter().find_map(|y| {
            let name = biome_at(x, *y, z)?;
            let lower = name.to_lowercase();
            wanted.iter().any(|word| lower.contains(word.as_str())).then_some(name)
        })
    };
    let rings = (radius / BIOME_STEP as f64).ceil() as i64;
    let home = Column { x: round(near.x as f64 / BIOME_STEP as f64) as i64 * BIOME_STEP, z: round(near.z as f64 / BIOME_STEP as f64) as i64 * BIOME_STEP };
    for ring in 0..=rings {
        let mut best: Option<SeedSpot> = None;
        for dx in -ring..=ring {
            for dz in -ring..=ring {
                if dx.abs().max(dz.abs()) != ring {
                    continue;
                }
                let x = home.x + dx * BIOME_STEP;
                let z = home.z + dz * BIOME_STEP;
                let away = hypot(&[(x - near.x) as f64, (z - near.z) as f64]);
                if away > radius || best.as_ref().is_some_and(|best| away >= best.away as f64) {
                    continue;
                }
                if let Some(name) = matches(x, z) {
                    best = Some(SeedSpot { kind: name, x, z, dimension: dimension.to_string(), y: None, estimate: None, away: round(away) as i64 });
                }
            }
        }
        if best.is_some() {
            return best;
        }
    }
    None
}

/** Nether blocks to a block of the overworld. */
const NETHER_SCALE: f64 = 8.0;
const SLIME: &str = "slime_chunk";

/**
 * What is only an estimate, and the words for it. The figures are from one world, 42 monster rooms read out of the
 * loaded chunks of seven areas, counted by hand (see wasm/seedtools/README.md): of the spots the test of the terrain
 * keeps, a little more than half had a room, and about three rooms in four were kept.
 */
fn estimate_of(kind: &str) -> Option<&'static str> {
    match kind {
        "dungeon" => Some("a monster room is only made where the terrain allows it, and the seed alone cannot tell that for sure: in a test, about 6 spots out of 10 had a room, and about 1 room in 4 was missed"),
        _ => None,
    }
}

struct SeedTools {
    seed: i64,
    structures: Option<Rc<dyn Structures>>,
    dimension_of: IndexMap<String, String>,
}

/**
 * The seed tools: slime chunks, worked out here, and, when the structure rules are given
 * (structures.rs), every structure of the version of the game. Without them only the slime chunks
 * are told of, and `kinds()` says so.
 */
pub fn create_seed(seed: i64, structures: Option<Rc<dyn Structures>>) -> Rc<dyn Seed> {
    let dimension_of = structures.iter().flat_map(|structures| structures.kinds()).map(|kind| (kind.name, kind.dimension)).collect();
    Rc::new(SeedTools { seed, structures, dimension_of })
}

impl Seed for SeedTools {
    fn kinds(&self) -> Vec<String> {
        std::iter::once(SLIME.to_string()).chain(self.dimension_of.keys().cloned()).collect()
    }

    fn locate(&self, kind: &str, near: Column, radius: f64, from: Option<&str>) -> Option<SeedSpot> {
        let from = from.unwrap_or("overworld");
        if kind == SLIME {
            return if from == "overworld" { nearest_slime_chunk(self.seed, near, radius) } else { None };
        }
        let dimension = self.dimension_of.get(kind)?;
        let structures = self.structures.as_ref()?;
        // Where the spot is in the dimension of the structure: the nether is eight times smaller, the end has the one island to start from.
        let scale = |name: &str| if name == "the_nether" { NETHER_SCALE } else { 1.0 };
        let near = Spot::from(near);
        let start = if dimension == from {
            near
        } else if dimension == "the_end" {
            Spot { x: 0.0, z: 0.0 }
        } else {
            Spot { x: near.x * scale(from) / scale(dimension), z: near.z * scale(from) / scale(dimension) }
        };
        let found = structures.locate(kind, start.x, start.z, round(radius / scale(dimension)).max(1.0))?;
        let away = hypot(&[found.x as f64 - start.x, found.z as f64 - start.z]) * scale(dimension);
        Some(SeedSpot { kind: kind.to_string(), x: found.x, z: found.z, dimension: dimension.clone(), y: found.y, estimate: estimate_of(kind).map(str::to_string), away: round(away) as i64 })
    }

    // The biomes of the dimension the bot is in, at its own coordinates; the end has its own, which no habitat asks for.
    fn biome(&self, words: &[String], near: Column, radius: f64, dimension: Option<&str>) -> Option<SeedSpot> {
        let structures = self.structures.as_ref()?;
        let dimension = dimension.unwrap_or("overworld");
        nearest_biome(&|x, y, z| structures.biome_at(x as f64, y, z as f64, dimension), words, near, radius, dimension)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORIGIN: Column = Column { x: 0, z: 0 };

    #[test]
    fn java_util_random_the_first_int_the_language_itself_gives() {
        // Known from Java: new Random(0).nextInt() and new Random(42).nextInt().
        assert_eq!(JavaRandom::new(0).next_int(), -1155484576);
        assert_eq!(JavaRandom::new(42).next_int(), -1170105035);
        // With a bound it is the same draw cut down: 1562431130 is that of seed 42, shifted by one bit.
        assert_eq!(JavaRandom::new(42).next_int_below(100), 30);
        assert_eq!(JavaRandom::new(42).next_int_below(10), 0);
    }

    #[test]
    fn words_typed_as_a_seed_are_taken_by_their_hash_as_the_game_does() {
        assert_eq!(string_hash(""), 0);
        assert_eq!(string_hash("a"), 97);
        assert_eq!(string_hash("Hello"), 69609650);
        assert_eq!(parse_seed("Hello"), Some(69609650));
        assert_eq!(parse_seed(" -1234567890123 "), Some(-1234567890123));
        assert_eq!(parse_seed(""), None);
        assert_eq!(parse_seed("   "), None);
    }

    #[test]
    fn about_one_chunk_in_ten_is_a_slime_chunk_and_the_answer_does_not_change() {
        let seed = 123456789;
        let total = 200 * 200;
        let slimes = (-100..100).flat_map(|x| (-100..100).map(move |z| (x, z))).filter(|(x, z)| is_slime_chunk(seed, *x, *z)).count();
        assert!((slimes as f64 / total as f64 - 0.1).abs() < 0.01, "{slimes} of {total}");
        assert_eq!(is_slime_chunk(seed, 7, -3), is_slime_chunk(seed, 7, -3));
        // Another seed, another map.
        let differ = (0..50).filter(|x| is_slime_chunk(seed, *x, 0) != is_slime_chunk(987654321, *x, 0)).count();
        assert!(differ > 0);
    }

    #[test]
    fn the_nearest_slime_chunk_is_the_nearest_of_all_not_only_the_first_found() {
        let seed = -4172144997902289642;
        let near = Column { x: 37, z: -250 };
        let found = nearest_slime_chunk(seed, near, 400.0).expect("a slime chunk within 400 blocks");
        // Brute force over the same area.
        let mut best = f64::INFINITY;
        for cx in -40..=40i64 {
            for cz in -60..=20i64 {
                if is_slime_chunk(seed, cx as i32, cz as i32) {
                    best = best.min(hypot(&[(cx * 16 + 8 - near.x) as f64, (cz * 16 + 8 - near.z) as f64]));
                }
            }
        }
        assert_eq!(found.away, round(best) as i64);
        assert!(is_slime_chunk(seed, found.x.div_euclid(16) as i32, found.z.div_euclid(16) as i32));
    }

    #[test]
    fn nothing_within_a_radius_too_small_none_not_a_far_one() {
        // A radius of less than one chunk may hold none, and must then say so.
        let spots: Vec<_> = (0..40).map(|index| nearest_slime_chunk(42, Column { x: index * 160, z: 0 }, 3.0)).collect();
        assert!(spots.iter().any(Option::is_none));
        for spot in spots.iter().flatten() {
            assert!(spot.away <= 3);
        }
    }

    #[test]
    fn the_seed_tools_know_only_what_they_can_find() {
        let tools = create_seed(42, None);
        assert_eq!(tools.kinds(), vec!["slime_chunk"]);
        assert_eq!(tools.locate("village", ORIGIN, 1000.0, None), None);
        assert_eq!(tools.locate("slime_chunk", ORIGIN, 1000.0, None).map(|spot| spot.kind), Some("slime_chunk".to_string()));
    }

    #[test]
    fn the_way_to_go_as_a_player_says_it_north_is_towards_smaller_z_east_towards_larger_x() {
        assert_eq!(compass(100.0, 0.0), "east");
        assert_eq!(compass(-100.0, 0.0), "west");
        assert_eq!(compass(0.0, -100.0), "north");
        assert_eq!(compass(0.0, 100.0), "south");
        assert_eq!(compass(100.0, -100.0), "north-east");
        assert_eq!(compass(-100.0, 100.0), "south-west");
        // The village of the test: from (935, 1713) to (752, 1184), mostly north, a little west.
        assert_eq!(compass(752.0 - 935.0, 1184.0 - 1713.0), "north");
        assert_eq!(compass(-183.0, -300.0), "north-west");
    }
}
