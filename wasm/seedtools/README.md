# seedtools

What the seed of a Minecraft world tells of where its structures are: villages, monuments,
fortresses, ancient cities... and slime chunks. It is [cubiomes](https://github.com/Cubitect/cubiomes)
(C, MIT, by Cubitect), compiled to one WebAssembly module with a small Rust door, and loaded in
Node by `src/companion/seed_wasm.ts` (through `node:wasi`).

Running the bot needs neither Rust nor a C compiler: the built module is kept in the repository
(`src/companion/seedtools.wasm`). Only a change to this crate asks for a rebuild:

    scripts/build-seed-wasm.sh

It needs Rust with the `wasm32-wasip1` target (`rustup target add wasm32-wasip1`). The C compiler
for WebAssembly, wasi-sdk, is downloaded once into `.toolchain/` at a pinned version and checked
against its hash. On Windows, run it from WSL. `cargo test` in this folder runs the Rust tests
natively.

## What is here

- `vendor/cubiomes`: the sources of cubiomes at commit `e61f90580cbdd883214a8054670dacae655e59c0`
  (2024-11-10, "Renamed MC_1_21_2 to MC_1_21_3"), unchanged. Not `quadbase.c`, which searches on
  several threads and is left out of the build.
- `src/shim.c`: hides the structures of cubiomes behind functions that take and give numbers.
- `src/lib.rs`: the search (one attempt per region, so the nearest is found ring by ring) and the
  functions the module exports.
- `build.rs`: compiles both. Note `-fwrapv`, as in the makefile of cubiomes: its generators rely on
  integers that wrap around, as Java's do, and without it an optimising compiler gets a slime chunk
  wrong (`src/companion/seed_wasm.test.ts` checks the JS slime chunks against cubiomes').

## Monster rooms

`seedtools_dungeon_attempts` gives where the game tries to put a monster room in a chunk (ten tries
high up, four deep down). The salts come from the order the game sorts its features in, read from
the data of the game itself: for the overworld of 26.1 the underground structures step is
fossil_upper, fossil_lower, monster_room, monster_room_deep. Checked against the spawners of a real
world: all four found in the loaded chunks are among the attempts (`seed_wasm.test.ts`). What the
seed cannot say is which attempt becomes a room: that depends on the terrain, caves included, and
nearly all of them come to nothing. Only 26.x is offered, the only version read from the game.

## Limits

- Versions: cubiomes stops at Minecraft 1.21.3, with 1.21.4 as its "winter drop". A newer game is
  taken for the newest it knows, which holds as long as the generation did not change.
- A position is where the generation attempt is, the biome allowing it. The terrain checks some
  structures make since 1.18 are not made, so a structure may be missing at a spot that is shown.
- Strongholds are the 128 of the game, worked out once per world (a search of the biomes for each) and
  then only measured. Their places are those of the generation: the first ring holds three, 1280 to
  2816 blocks from the origin.
