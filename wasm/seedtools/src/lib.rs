//! What the seed of a Minecraft world tells of where its structures are, for the companion's bot.
//!
//! The biomes and structure rules are cubiomes (C, MIT, vendored in `vendor/`), reached through a
//! thin shim; what is here is the search: a structure has one attempt per region, so the nearest
//! one is found by going out ring by ring from the region of the spot asked from.
//!
//! The module is loaded by `src/companion/seed_wasm.ts`. Numbers only cross the border: a seed as
//! two halves, positions in a small buffer that the caller lends.

use std::ffi::{c_char, c_int};

extern "C" {
    fn shim_version(major: c_int, minor: c_int, patch: c_int) -> c_int;
    fn shim_init(mc: c_int, seed_lo: u32, seed_hi: u32);
    fn shim_slime(seed_lo: u32, seed_hi: u32, chunk_x: c_int, chunk_z: c_int) -> c_int;
    fn shim_dungeon_attempts(chunk_x: c_int, chunk_z: c_int, out: *mut c_int, max: c_int) -> c_int;
    fn shim_solid(x: c_int, y: c_int, z: c_int) -> c_int;
    fn shim_dungeon_fits(x: c_int, y: c_int, z: c_int, half_x: c_int, half_z: c_int) -> c_int;
    fn shim_biome(dim: c_int, x: c_int, y: c_int, z: c_int) -> c_int;
    fn shim_biome_name(id: c_int) -> *const c_char;
    fn shim_kind_count() -> c_int;
    fn shim_kind_is_stronghold(index: c_int) -> c_int;
    fn shim_stronghold_count() -> c_int;
    fn shim_stronghold_pos(index: c_int, out: *mut c_int) -> c_int;
    fn shim_kind_name(index: c_int) -> *const c_char;
    fn shim_kind_dim(index: c_int) -> c_int;
    fn shim_region_blocks(index: c_int) -> c_int;
    fn shim_kind_config(index: c_int, out: *mut c_int) -> c_int;
    fn shim_pos(index: c_int, rx: c_int, rz: c_int, out: *mut c_int) -> c_int;
    fn shim_viable(index: c_int, x: c_int, z: c_int) -> c_int;
}

/// The nearest of the strongholds within `radius` blocks of (x, z). They come in rings round the
/// origin, 128 in all, and are worked out once for the world, so they are simply measured.
fn nearest_stronghold(x: i32, z: i32, radius: i32) -> Option<(i32, i32)> {
    let mut best: Option<(i32, i32, f64)> = None;
    for index in 0..unsafe { shim_stronghold_count() } {
        let mut at = [0 as c_int; 2];
        if unsafe { shim_stronghold_pos(index, at.as_mut_ptr()) } == 0 {
            continue;
        }
        let away = f64::from(at[0] - x).hypot(f64::from(at[1] - z));
        if away <= f64::from(radius) && best.map_or(true, |(_, _, known)| away < known) {
            best = Some((at[0], at[1], away));
        }
    }
    best.map(|(x, z, _)| (x, z))
}

/// The nearest structure of a kind within `radius` blocks of (x, z), the biome allowing it.
fn nearest(kind: c_int, x: i32, z: i32, radius: i32) -> Option<(i32, i32)> {
    if unsafe { shim_kind_is_stronghold(kind) } != 0 {
        return nearest_stronghold(x, z, radius);
    }
    let region = unsafe { shim_region_blocks(kind) };
    if region <= 0 {
        return None;
    }
    let (home_x, home_z) = (x.div_euclid(region), z.div_euclid(region));
    let rings = radius / region + 2;
    let mut best: Option<(i32, i32, f64)> = None;
    for ring in 0..=rings {
        // Each region of this ring is at least (ring - 1) regions away, wherever the spot is in its own region.
        if let Some((_, _, away)) = best {
            if f64::from((ring - 1) * region) >= away {
                break;
            }
        }
        for dx in -ring..=ring {
            for dz in -ring..=ring {
                if dx.abs().max(dz.abs()) != ring {
                    continue;
                }
                let mut at = [0 as c_int; 2];
                if unsafe { shim_pos(kind, home_x + dx, home_z + dz, at.as_mut_ptr()) } == 0 {
                    continue;
                }
                let away = f64::from(at[0] - x).hypot(f64::from(at[1] - z));
                // The biome is the dear check: made only for what could be the nearest.
                if away > f64::from(radius) || best.is_some_and(|(_, _, known)| away >= known) {
                    continue;
                }
                if unsafe { shim_viable(kind, at[0], at[1]) } == 0 {
                    continue;
                }
                best = Some((at[0], at[1], away));
            }
        }
    }
    best.map(|(x, z, _)| (x, z))
}

/// Gives the world: the version of the game, and the seed as two halves. 0 when it is known, -1 when
/// the version is older than the library knows.
#[no_mangle]
pub extern "C" fn seedtools_init(major: i32, minor: i32, patch: i32, seed_lo: u32, seed_hi: u32) -> i32 {
    let version = unsafe { shim_version(major, minor, patch) };
    if version < 0 {
        return -1;
    }
    unsafe { shim_init(version, seed_lo, seed_hi) };
    0
}

/// Is this chunk a slime chunk? The game's own draw, as cubiomes has it; it needs no world given.
#[no_mangle]
pub extern "C" fn seedtools_slime_chunk(seed_lo: u32, seed_hi: u32, chunk_x: i32, chunk_z: i32) -> i32 {
    unsafe { shim_slime(seed_lo, seed_hi, chunk_x, chunk_z) }
}

/// The attempts at a monster room in a chunk, six ints each (x, y, z, deep, half sizes): see `shim_dungeon_attempts`.
///
/// # Safety
/// `out` must point at room for `6 * max` ints.
#[no_mangle]
pub unsafe extern "C" fn seedtools_dungeon_attempts(chunk_x: i32, chunk_z: i32, out: *mut i32, max: i32) -> i32 {
    shim_dungeon_attempts(chunk_x, chunk_z, out, max)
}

/// Is this block solid by the terrain of the seed (before carvers and aquifers)? 1 or 0.
#[no_mangle]
pub extern "C" fn seedtools_solid(x: i32, y: i32, z: i32) -> i32 {
    unsafe { shim_solid(x, y, z) }
}

/// Would the terrain of the seed take a monster room centred here, with these half sizes? 1 or 0.
#[no_mangle]
pub extern "C" fn seedtools_dungeon_fits(x: i32, y: i32, z: i32, half_x: i32, half_z: i32) -> i32 {
    unsafe { shim_dungeon_fits(x, y, z, half_x, half_z) }
}

/// The biome of a dimension (0 the overworld, -1 the nether, 1 the end) at a block, as an id of the library.
#[no_mangle]
pub extern "C" fn seedtools_biome_at(dim: i32, x: i32, y: i32, z: i32) -> i32 {
    unsafe { shim_biome(dim, x, y, z) }
}

/// The name of a biome id, a C string that lives as long as the module.
#[no_mangle]
pub extern "C" fn seedtools_biome_name(id: i32) -> *const c_char {
    unsafe { shim_biome_name(id) }
}

/// How the game places a kind (salt, spacing, range, rarity in thousandths): four ints, for checking against the game.
///
/// # Safety
/// `out` must point at room for four ints.
#[no_mangle]
pub unsafe extern "C" fn seedtools_kind_config(index: i32, out: *mut i32) -> i32 {
    shim_kind_config(index, out)
}

#[no_mangle]
pub extern "C" fn seedtools_kind_count() -> i32 {
    unsafe { shim_kind_count() }
}

/// The name of a kind of structure, a C string that lives as long as the module.
#[no_mangle]
pub extern "C" fn seedtools_kind_name(index: i32) -> *const c_char {
    unsafe { shim_kind_name(index) }
}

/// The dimension of a kind: -1 the nether, 0 the overworld, 1 the end, 99 when this version of the game has none.
#[no_mangle]
pub extern "C" fn seedtools_kind_dim(index: i32) -> i32 {
    unsafe { shim_kind_dim(index) }
}

/// The nearest structure of a kind to (x, z), in the coordinates of its own dimension. 1 and `out`
/// holds x and z; 0 when there is none within `radius`.
///
/// # Safety
/// `out` must point at room for two ints.
#[no_mangle]
pub unsafe extern "C" fn seedtools_locate(kind: i32, x: i32, z: i32, radius: i32, out: *mut i32) -> i32 {
    match nearest(kind, x, z, radius) {
        Some((found_x, found_z)) => {
            *out = found_x;
            *out.add(1) = found_z;
            1
        }
        None => 0,
    }
}

/// Room of `len` bytes in the module's memory, for the caller to write into; never freed (a few ints, once).
#[no_mangle]
pub extern "C" fn seedtools_alloc(len: usize) -> *mut u8 {
    Box::leak(vec![0u8; len].into_boxed_slice()).as_mut_ptr()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn world(seed: u64) {
        assert_eq!(seedtools_init(1, 21, 1, seed as u32, (seed >> 32) as u32), 0);
    }

    #[test]
    fn a_village_is_found_and_is_the_nearest() {
        world(42);
        let village = (0..seedtools_kind_count()).find(|&i| unsafe { std::ffi::CStr::from_ptr(seedtools_kind_name(i)) }.to_str() == Ok("village")).unwrap();
        let (x, z) = nearest(village, 0, 0, 3000).expect("a village within 3000 blocks");
        assert!(f64::from(x).hypot(f64::from(z)) <= 3000.0);
        // Asked again from where it is, the nearest is itself.
        assert_eq!(nearest(village, x, z, 100), Some((x, z)));
    }

    #[test]
    fn the_strongholds_come_in_rings_round_the_origin() {
        world(42);
        let count = unsafe { shim_stronghold_count() };
        assert_eq!(count, 128);
        // The first ring holds three, 1280 to 2816 blocks from the origin, give or take the search for a biome.
        for index in 0..3 {
            let mut at = [0 as c_int; 2];
            assert_eq!(unsafe { shim_stronghold_pos(index, at.as_mut_ptr()) }, 1);
            let away = f64::from(at[0]).hypot(f64::from(at[1]));
            assert!((1280.0 - 130.0..=2816.0 + 130.0).contains(&away), "stronghold {index} is {away} blocks from the origin");
        }
    }

    #[test]
    fn a_version_older_than_the_library_is_refused() {
        assert_eq!(seedtools_init(1, 8, 9, 0, 0), -1);
    }
}
