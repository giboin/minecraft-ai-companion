//! What the seed of a world tells: slime chunks, worked out here as the game does, and the
//! structures and biomes, from cubiomes (`wasm/seedtools`, linked natively: no WebAssembly here).
//! `seed.rs` is the port of `src/companion/seed.ts`, `structures.rs` of `seed_wasm.ts`.
pub mod seed;
pub mod structures;

pub use seed::{compass, create_seed, is_slime_chunk, nearest_biome, nearest_slime_chunk, parse_seed, string_hash, JavaRandom, BIOME_RADIUS, LOCATE_RADIUS};
pub use structures::{open_world, DungeonAttempt, Found, StructureKind, Structures, DUNGEON};
