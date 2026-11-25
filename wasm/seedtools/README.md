# seedtools

What the seed of a Minecraft world tells of where its structures are: villages, monuments,
fortresses, ancient cities... and slime chunks. It is [cubiomes](https://github.com/Cubitect/cubiomes)
(C, MIT, by Cubitect) in the version of [Conflux-Union](https://github.com/Conflux-Union/cubiomes), which knows the game
up to 26.3, compiled to one WebAssembly module with a small Rust door, and loaded in
Node by `src/companion/seed_wasm.ts` (through `node:wasi`).

Running the bot needs neither Rust nor a C compiler: the built module is kept in the repository
(`src/companion/seedtools.wasm`). Only a change to this crate asks for a rebuild:

    scripts/build-seed-wasm.sh

It needs Rust with the `wasm32-wasip1` target (`rustup target add wasm32-wasip1`). The C compiler
for WebAssembly, wasi-sdk, is downloaded once into `.toolchain/` at a pinned version and checked
against its hash. On Windows, run it from WSL. `cargo test` in this folder runs the Rust tests
natively.

## What is here

- `vendor/cubiomes`: the sources of the fork, unchanged and cut down to what is built (see its `VENDORED.md`: where it
  comes from, what is left out, and the review it went through).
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
world: every one of the 42 monster rooms read out of the loaded chunks of seven areas is one of the attempts.

What the seed cannot say is which attempt becomes a room: that depends on the terrain, caves included, and
only about one attempt in 830 does. `seedtools_dungeon_fits` runs the game's own test on the terrain the
seed makes (the density function of the fork, and the cave and canyon carvers): a solid floor and ceiling, and one
to five ways in. In the same 42 rooms and 34,662 attempts it kept 53 attempts, 31 of them real rooms: a little over
half of what it shows is a room, and about three rooms in four are shown. Relaxing the test made it worse
(28% of the kept spots real with two holes allowed, 12% with eight). The rooms it misses mostly have a way in from
a cavity that is not modelled (water-bearing aquifers, other structures). The counts were made by hand with
`scripts/scout.ts` on one world of seed 889631183908453648, in version 26.1; nothing here reproduces them
automatically. Only 26.x is offered, the only version read from the game.

## Limits

- Versions: the fork stops at 26.3, a newer game is taken for that one. The structures it gives in 26.1 were
  the same, spot for spot, as those of the upstream cubiomes, and each was confirmed by the game (`/locate`, from the
  spot: "0 blocks away").
- A position is where the generation attempt is, the biome allowing it. The terrain checks some
  structures make since 1.18 are not made, so a structure may be missing at a spot that is shown.
- Strongholds are the 128 of the game, worked out once per world (a search of the biomes for each) and
  then only measured. Their places are those of the generation: the first ring holds three, 1280 to
  2816 blocks from the origin.
