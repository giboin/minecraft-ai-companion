// The structure rules of the game, as cubiomes has them (wasm/seedtools). In the Node bot they are a
// WebAssembly module, one instance per world; here the same crate is linked natively. Its world is
// one global of the C library: a `World` remembers its seed and version, and makes the library's
// world its own again before each question when another was asked in between.
use std::ffi::CStr;
use std::os::raw::c_char;
use std::rc::Rc;
use std::sync::Mutex;

use vocab::js::{hypot, round};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StructureKind {
    pub name: String,
    /** "overworld", "the_nether" or "the_end": the dimension the structure is in, and its coordinates are those of. */
    pub dimension: String,
}

/// A structure found: `y` is given for what has a depth worth knowing (a dungeon).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Found {
    pub x: i64,
    pub z: i64,
    pub y: Option<i64>,
}

/** Where the game tries a monster room: its centre, and the half sizes of the room it would make. */
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DungeonAttempt {
    pub x: i64,
    pub y: i64,
    pub z: i64,
    pub deep: bool,
    pub half_x: i64,
    pub half_z: i64,
}

pub trait Structures {
    /** The kinds of structure this version of the game has. */
    fn kinds(&self) -> Vec<StructureKind>;
    /**
     * The nearest of a kind to (x, z), within `radius` blocks, in the coordinates of its dimension; None when there is none.
     */
    fn locate(&self, name: &str, x: f64, z: f64, radius: f64) -> Option<Found>;
    /** Is this chunk a slime chunk? As cubiomes works it out from the seed. */
    fn slime(&self, chunk_x: i32, chunk_z: i32) -> bool;
    /**
     * Where the game tries to put a monster room in a chunk: ten tries high up, four deep down. A
     * room is only made where the terrain there fits: about one attempt in 830 became one (see
     * wasm/seedtools/README.md); `dungeon_fits` says which are likely. None for a version whose
     * order of features is not known here: only 26.x was read from the game.
     */
    fn dungeon_attempts(&self, chunk_x: i64, chunk_z: i64) -> Option<Vec<DungeonAttempt>>;
    /**
     * Would the terrain the seed makes take this room? The game's own test, on the density function of the seed:
     * a solid floor and ceiling, and one to five ways in. The caves a carver cuts and the water of an aquifer
     * are not in it, so this is an estimate, not what the game will do.
     */
    fn dungeon_fits(&self, attempt: &DungeonAttempt) -> bool;
    /** The name of the biome of a dimension at a block ("swamp", "crimson_forest"...), None when the library has none there. */
    fn biome_at(&self, x: f64, y: i64, z: f64, dimension: &str) -> Option<String>;
}

fn dimension_named(id: i32) -> Option<&'static str> {
    match id {
        -1 => Some("the_nether"),
        0 => Some("overworld"),
        1 => Some("the_end"),
        _ => None,
    }
}

fn dimension_id(name: &str) -> i32 {
    match name {
        "the_nether" => -1,
        "the_end" => 1,
        _ => 0,
    }
}

/** The kind that is worked out from the terrain, not from a table of structures. */
pub const DUNGEON: &str = "dungeon";
/**
 * How many chunks a search for a dungeon looks into at most: each one asks the terrain of the seed and its caves,
 * about ten milliseconds, and the bot waits meanwhile. Dungeons are one in some fifty chunks, so the nearest is
 * rarely further than a hundred and fifty blocks.
 */
const DUNGEON_CHUNKS: usize = 300;

/** Larger than any version of the game: what cubiomes takes for "the newest it knows". */
const UNKNOWN_VERSION: i32 = 99;

/** "1.21.1" as three numbers; a version that is not written that way is taken for one newer than the library knows. */
fn version_of(text: &str) -> [i32; 3] {
    let mut parts = text.trim().split('.').map(|part| part.chars().take_while(char::is_ascii_digit).collect::<String>());
    let number = |part: Option<String>| part.filter(|digits| !digits.is_empty()).and_then(|digits| digits.parse::<i32>().ok());
    match (number(parts.next()), number(parts.next())) {
        (Some(major), Some(minor)) => [major, minor, number(parts.next()).unwrap_or(0)],
        _ => [UNKNOWN_VERSION, 0, 0],
    }
}

/// The world the C library currently holds: one at a time, for the whole process.
static CURRENT: Mutex<Option<(i64, [i32; 3])>> = Mutex::new(None);

struct World {
    seed: i64,
    version: [i32; 3],
    kinds: Vec<(StructureKind, i32)>,
    rooms_known: bool,
}

fn halves(seed: i64) -> (u32, u32) {
    (seed as u64 as u32, ((seed as u64) >> 32) as u32)
}

fn text(pointer: *const c_char) -> Option<String> {
    if pointer.is_null() {
        return None;
    }
    // A C string that lives as long as the library.
    Some(unsafe { CStr::from_ptr(pointer) }.to_string_lossy().into_owned())
}

/// Ask the library something about the world of (seed, version), which is made its own first.
fn within<T>(seed: i64, version: [i32; 3], ask: impl FnOnce() -> T) -> Option<T> {
    let mut current = CURRENT.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if *current != Some((seed, version)) {
        let (low, high) = halves(seed);
        if seedtools::seedtools_init(version[0], version[1], version[2], low, high) != 0 {
            return None;
        }
        *current = Some((seed, version));
    }
    Some(ask())
}

impl World {
    fn ask<T>(&self, ask: impl FnOnce() -> T) -> T {
        within(self.seed, self.version, ask).expect("a world that opened once opens again")
    }

    fn attempts_of(&self, chunk_x: i64, chunk_z: i64) -> Vec<DungeonAttempt> {
        self.ask(|| {
            let mut numbers = [0i32; 6 * 20];
            let count = unsafe { seedtools::seedtools_dungeon_attempts(chunk_x as i32, chunk_z as i32, numbers.as_mut_ptr(), 20) }.max(0) as usize;
            numbers.chunks(6).take(count).map(|n| DungeonAttempt { x: n[0].into(), y: n[1].into(), z: n[2].into(), deep: n[3] == 1, half_x: n[4].into(), half_z: n[5].into() }).collect()
        })
    }

    fn fits(&self, attempt: &DungeonAttempt) -> bool {
        self.ask(|| seedtools::seedtools_dungeon_fits(attempt.x as i32, attempt.y as i32, attempt.z as i32, attempt.half_x as i32, attempt.half_z as i32) != 0)
    }

    fn nearest_dungeon(&self, x: f64, z: f64, radius: f64) -> Option<Found> {
        let home = ((x / 16.0).floor() as i64, (z / 16.0).floor() as i64);
        let mut best: Option<(DungeonAttempt, f64)> = None;
        let mut looked = 0;
        let mut ring = 0i64;
        while looked < DUNGEON_CHUNKS {
            // The chunks of a ring are at least (ring - 1) chunks away.
            if best.is_some_and(|(_, away)| ((ring - 1) * 16) as f64 >= away) {
                break;
            }
            for dx in -ring..=ring {
                for dz in -ring..=ring {
                    if dx.abs().max(dz.abs()) != ring {
                        continue;
                    }
                    looked += 1;
                    for attempt in self.attempts_of(home.0 + dx, home.1 + dz) {
                        let away = hypot(&[attempt.x as f64 - x, attempt.z as f64 - z]);
                        if away > radius || best.is_some_and(|(_, known)| away >= known) || !self.fits(&attempt) {
                            continue;
                        }
                        best = Some((attempt, away));
                    }
                }
            }
            ring += 1;
        }
        best.map(|(attempt, _)| Found { x: attempt.x, z: attempt.z, y: Some(attempt.y) })
    }
}

/** The world of a seed, for a version of the game. None when the library does not know a version that old. */
pub fn open_world(seed: i64, version: &str) -> Option<Rc<dyn Structures>> {
    let version = version_of(version);
    let mut kinds = within(seed, version, || {
        (0..seedtools::seedtools_kind_count())
            // Structures this version of the game does not have are left out.
            .filter_map(|index| Some((StructureKind { name: text(seedtools::seedtools_kind_name(index))?, dimension: dimension_named(seedtools::seedtools_kind_dim(index))?.to_string() }, index)))
            .collect::<Vec<_>>()
    })?;
    let rooms_known = version[0] >= 26 && version[0] != UNKNOWN_VERSION;
    if rooms_known {
        kinds.push((StructureKind { name: DUNGEON.to_string(), dimension: "overworld".to_string() }, -1));
    }
    Some(Rc::new(World { seed, version, kinds, rooms_known }))
}

impl Structures for World {
    fn kinds(&self) -> Vec<StructureKind> {
        self.kinds.iter().map(|(kind, _)| kind.clone()).collect()
    }

    fn locate(&self, name: &str, x: f64, z: f64, radius: f64) -> Option<Found> {
        if name == DUNGEON && self.rooms_known {
            return self.nearest_dungeon(x, z, radius);
        }
        let (_, index) = self.kinds.iter().find(|(kind, _)| kind.name == name)?;
        self.ask(|| {
            let mut out = [0i32; 2];
            let found = unsafe { seedtools::seedtools_locate(*index, round(x) as i32, round(z) as i32, round(radius) as i32, out.as_mut_ptr()) };
            (found != 0).then(|| Found { x: out[0].into(), z: out[1].into(), y: None })
        })
    }

    fn slime(&self, chunk_x: i32, chunk_z: i32) -> bool {
        let (low, high) = halves(self.seed);
        seedtools::seedtools_slime_chunk(low, high, chunk_x, chunk_z) != 0
    }

    fn dungeon_attempts(&self, chunk_x: i64, chunk_z: i64) -> Option<Vec<DungeonAttempt>> {
        self.rooms_known.then(|| self.attempts_of(chunk_x, chunk_z))
    }

    fn dungeon_fits(&self, attempt: &DungeonAttempt) -> bool {
        self.rooms_known && self.fits(attempt)
    }

    fn biome_at(&self, x: f64, y: i64, z: f64, dimension: &str) -> Option<String> {
        self.ask(|| {
            let id = seedtools::seedtools_biome_at(dimension_id(dimension), round(x) as i32, y as i32, round(z) as i32);
            if id < 0 {
                return None;
            }
            text(seedtools::seedtools_biome_name(id))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::seed::{create_seed, is_slime_chunk};
    use vocab::Column;

    fn world_of(seed: i64, version: &str) -> Rc<dyn Structures> {
        open_world(seed, version).unwrap_or_else(|| panic!("a world of version {version}"))
    }
    fn world(seed: i64) -> Rc<dyn Structures> {
        world_of(seed, "1.21.1")
    }
    fn at(x: i64, z: i64) -> Option<Found> {
        Some(Found { x, z, y: None })
    }

    #[test]
    fn the_slime_chunks_worked_out_here_are_those_of_cubiomes_for_any_seed() {
        for seed in [0, 42, -1, 123456789012345, -4172144997902289642, i64::MAX] {
            let tools = world(seed);
            for x in -60..60 {
                for z in -60..60 {
                    assert_eq!(is_slime_chunk(seed, x, z), tools.slime(x, z), "seed {seed}, chunk {x} {z}");
                }
            }
        }
    }

    #[test]
    fn a_world_knows_the_structures_of_its_version_of_the_game() {
        let names = |version: &str| world_of(42, version).kinds().into_iter().map(|kind| kind.name).collect::<Vec<_>>();
        for kind in ["village", "mineshaft", "ocean_monument", "woodland_mansion", "ancient_city", "nether_fortress", "bastion_remnant", "end_city", "trial_chambers"] {
            assert!(names("1.21.1").iter().any(|name| name == kind), "{kind}");
        }
        // What came with a version is not in the ones before it.
        assert!(names("1.20.4").iter().any(|name| name == "trail_ruins"));
        assert!(!names("1.19.2").iter().any(|name| name == "trail_ruins"));
        assert!(!names("1.20.4").iter().any(|name| name == "trial_chambers"));
        let dimension = |name: &str| world(42).kinds().into_iter().find(|kind| kind.name == name).map(|kind| kind.dimension);
        assert_eq!(dimension("village").as_deref(), Some("overworld"));
        assert_eq!(dimension("nether_fortress").as_deref(), Some("the_nether"));
        assert_eq!(dimension("end_city").as_deref(), Some("the_end"));
    }

    #[test]
    fn a_version_older_than_the_library_knows_opens_no_world() {
        assert!(open_world(42, "1.8.9").is_none());
        assert!(open_world(42, "1.12.2").is_none());
    }

    #[test]
    fn the_nearest_village_is_within_the_radius_the_same_every_time_and_the_nearest_of_those_asked_from_its_own_place() {
        let tools = world(42);
        let found = tools.locate("village", 0.0, 0.0, 4000.0).expect("a village");
        assert!(hypot(&[found.x as f64, found.z as f64]) <= 4000.0);
        assert_eq!(tools.locate("village", 0.0, 0.0, 4000.0), Some(found));
        assert_eq!(tools.locate("village", found.x as f64, found.z as f64, 200.0), Some(found));
        assert_eq!(tools.locate("village", 0.0, 0.0, 0.0), None, "a radius of nothing holds nothing, unless the spot is on one");
        assert_eq!(tools.locate("not_a_structure", 0.0, 0.0, 4000.0), None);
    }

    #[test]
    fn the_strongholds_the_nearest_of_the_128() {
        let tools = world(42);
        assert_eq!(tools.kinds().into_iter().find(|kind| kind.name == "stronghold").map(|kind| kind.dimension).as_deref(), Some("overworld"));
        let first = tools.locate("stronghold", 0.0, 0.0, 5000.0).expect("a stronghold");
        // The first ring: three strongholds 1280 to 2816 blocks out, give or take the search for a biome.
        let away = hypot(&[first.x as f64, first.z as f64]);
        assert!((1280.0 - 130.0..=2816.0 + 130.0).contains(&away), "{away} blocks from the origin");
        assert_eq!(tools.locate("stronghold", 0.0, 0.0, 5000.0), Some(first));
        // Far out, the nearest is another one.
        let far = tools.locate("stronghold", 6000.0, 6000.0, 20000.0).expect("a stronghold far out");
        assert!(hypot(&[far.x as f64 - 6000.0, far.z as f64 - 6000.0]) < hypot(&[first.x as f64 - 6000.0, first.z as f64 - 6000.0]) + 1.0);
    }

    #[test]
    fn another_seed_another_map() {
        // Two worlds held at once: each is asked in turn, and each answers for its own seed.
        let (here, there) = (world(42), world(43));
        let found = here.locate("village", 0.0, 0.0, 4000.0);
        assert_ne!(found, there.locate("village", 0.0, 0.0, 4000.0));
        assert_eq!(found, here.locate("village", 0.0, 0.0, 4000.0));
    }

    #[test]
    fn through_the_port_slime_chunks_and_structures_alike_the_nether_in_its_own_coordinates() {
        let tools = create_seed(42, Some(world(42)));
        assert_eq!(tools.kinds()[..2], ["slime_chunk", "village"]);
        let village = tools.locate("village", Column { x: 100, z: -100 }, 4000.0, None).expect("a village");
        assert_eq!(village.dimension, "overworld");
        let fortress = tools.locate("nether_fortress", Column { x: 800, z: 800 }, 4000.0, None).expect("a fortress");
        assert_eq!(fortress.dimension, "the_nether");
        // The nether is searched around one eighth of the spot: the fortress is within 4000 / 8 blocks of (100, 100).
        assert!(hypot(&[fortress.x as f64 - 100.0, fortress.z as f64 - 100.0]) <= 500.0);
        assert!(fortress.away <= 4000 + 8);
        assert_eq!(tools.locate("slime_chunk", Column { x: 0, z: 0 }, 500.0, None).map(|spot| spot.dimension).as_deref(), Some("overworld"));
        // Without the rules, only the slime chunks are told of.
        assert_eq!(create_seed(42, None).kinds(), vec!["slime_chunk"]);
        assert_eq!(create_seed(42, None).locate("village", Column { x: 0, z: 0 }, 4000.0, None), None);
    }

    const REAL: i64 = 889631183908453648;

    #[test]
    fn the_monster_room_attempts_are_those_of_the_game_the_spawners_of_a_real_world_are_among_them() {
        // Spawners read out of the loaded chunks of a world of this seed, version 26.1, around (753, 1189):
        // each is the centre of a monster room, and each is one of the attempts worked out here, late ones included.
        let tools = world_of(REAL, "26.1");
        for (x, y, z) in [(807i64, 1i64, 1202i64), (661, -46, 1102), (617, 13, 1063), (899, -6, 1313)] {
            let attempts = tools.dungeon_attempts(x.div_euclid(16), z.div_euclid(16)).expect("26.1 has them");
            assert!(attempts.iter().any(|attempt| attempt.x == x && attempt.y == y && attempt.z == z), "a room at {x} {y} {z}");
        }
        // Fourteen tries a chunk: most of them come to nothing, since the terrain has to fit.
        let attempts = tools.dungeon_attempts(0, 0).unwrap();
        assert_eq!(attempts.len(), 14);
        assert_eq!(attempts.iter().filter(|attempt| attempt.deep).count(), 4);
        // Not offered for a version whose order of features was not read from the game.
        assert!(world_of(REAL, "1.21.1").dungeon_attempts(0, 0).is_none());
    }

    #[test]
    fn mineshafts_found_within_a_few_chunks_and_the_same_every_time() {
        let tools = world_of(REAL, "26.1");
        let found = tools.locate("mineshaft", 935.0, 1713.0, 3000.0).expect("a mineshaft");
        assert!(hypot(&[found.x as f64 - 935.0, found.z as f64 - 1713.0]) < 600.0);
        assert_eq!(tools.locate("mineshaft", 935.0, 1713.0, 3000.0), Some(found));
        // Confirmed by the game for eight spots of this world: it answers "0 blocks away" from each.
        assert_eq!(Some(found), at(944, 1824));
    }

    #[test]
    fn a_dungeon_is_found_from_the_terrain_of_the_seed_the_real_one_in_reach_is_the_nearest_and_only_26_has_them() {
        let tools = world_of(REAL, "26.1");
        assert_eq!(tools.kinds().into_iter().find(|kind| kind.name == "dungeon").map(|kind| kind.dimension).as_deref(), Some("overworld"));
        assert!(!world_of(REAL, "1.21.1").kinds().iter().any(|kind| kind.name == "dungeon"));
        // A real monster room of this world, read out of the game: from beside it, it is the nearest the test of the terrain keeps.
        assert_eq!(tools.locate("dungeon", 663.0, 1100.0, 200.0), Some(Found { x: 661, y: Some(-46), z: 1102 }));
        // And a place with none near enough answers none, not something far.
        assert_eq!(tools.locate("dungeon", 663.0, 1100.0, 1.0), None);
        // The search is bounded: it never keeps the bot waiting long.
        let started = std::time::Instant::now();
        tools.locate("dungeon", -20000.0, 20000.0, 6000.0);
        assert!(started.elapsed().as_secs() < 15, "{:?}", started.elapsed());
    }

    #[test]
    fn the_structures_of_the_nether_and_the_end_are_those_the_game_confirmed_in_their_own_coordinates() {
        let tools = world_of(REAL, "26.1");
        // Asked of the game from each of these spots, in its own dimension: "0 blocks away".
        assert_eq!(tools.locate("nether_fortress", 0.0, 0.0, 4000.0), at(-304, 64));
        assert_eq!(tools.locate("nether_fortress", 900.0, -700.0, 4000.0), at(896, -592));
        assert_eq!(tools.locate("bastion_remnant", -600.0, 500.0, 4000.0), at(-640, 496));
        // An end city needs a surface high enough as well as the biome: without that test, the three first answers here were over the void.
        assert_eq!(tools.locate("end_city", 1200.0, 300.0, 4000.0), at(1936, -256));
        assert_eq!(tools.locate("end_city", -2000.0, 1500.0, 4000.0), at(-1568, 1696));
    }
}
