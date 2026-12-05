# Rust for the companion: tried, measured, dropped

In December 2026 the deciding layers of the companion (engine, tasks, patterns, brain: layers 4 to 7 of `CLAUDE.md`)
were ported to Rust, file for file, beside the Node bot. The port worked in game and was then removed: commit
`c7db528` holds it (`companion-rs/`), should it be wanted again. The bug fixes it found in the TypeScript were kept.

## Why it could only go half way

mineflayer, its path-finder and `minecraft-data` exist in JavaScript only, and the hands, bricks and compositions
(layers 1 to 3) are written against them. The Rust bot therefore still started a Node child, the body, and asked it
every reading of the world over a local socket (one JSON line per call, the two ports of `adapter.ts`).

## What was measured

Out of game, same inputs on both sides, Apple M5 Pro, Node 26 against Rust in `--release`. The benches were throwaway
scripts: the planner timed on the same states written as JSON, whole tasks run by the engine over the fake game of
the tests, and the Rust engine over its real bridge with a Node body serving that same fake game.

| Planner, one plan, warm | Node | Rust |
|---|---|---|
| Stone pickaxe from nothing | 2.32 ms | 1.53 ms |
| Two iron ingots | 1.20 ms | 0.69 ms |
| Diamond pickaxe from nothing | 1.32 ms | 0.73 ms |
| A platform of 100 cells | 0.29 ms | 0.15 ms |
| First call, cold | 8.7 ms | 3.3 ms |
| Building the knowledge tables | 27 ms | 2.6 ms |

| A whole task in the fake game (median) | Node | Rust alone | Rust over the bridge | Readings of the world |
|---|---|---|---|---|
| Stone pickaxe, trees out of sight | 46 ms | 32 ms | 84 ms | 2,158 |
| Dig a room of 3x4x2 | 27 ms | 15 ms | 122 ms | 4,579 |
| A wall of 5x3 | 0.4 ms | 0.3 ms | 21 ms | 915 |
| A nether portal | 0.4 ms | 0.3 ms | 32 ms | 1,393 |
| A wheat field of 5x5 | 23 ms | 15 ms | 760 ms | 32,179 |

- **Pure computation: about twice as fast in Rust**, no more: Node compiles hot code as it runs.
- **Across the bridge: slower than Node.** A reading of the world cost 23 µs (132 µs for 200 positions) where the Node
  bot makes a function call. The wheat field came to about 15 ms of deciding per gesture, against 0.5 ms. This is a
  floor: the test body had no mineflayer behind it, and a real one answers when its event loop is free.
- **Seed tools: 10 to 15 % faster natively** than as WebAssembly (the nearest stronghold: 706 ms against 796 ms). It
  is the same C code on both sides.
- **Memory and start: the clear gain.** `check-pattern` on a pattern: 0.04 s and 10 MB against 0.19 s and 143 MB. Code
  loaded before any game: 90 MB for the body plus the Rust process, against 153 MB for the agent plus 80 MB for the
  MindServer. The memory of the Rust bot itself was not measured in game.
- **None of it shows in game.** In the journal of real sessions a turn of the model takes 2.3 s (median, 7 s at the
  ninth decile), a brick 250 ms (2 s), and the engine pauses 500 ms between two gestures.

## Leads looked at

- **Reading the world in one go.** A snapshot per perception instead of hundreds of calls would have taken most of the
  cost of the bridge away while keeping two processes. Not built.
- **Rust inside the Node process** (a native module with napi-rs, or WebAssembly as for the seed tools): a reading
  becomes a function call again. But Node becomes the host once more, the engine is single-threaded and not `Send`
  where napi-rs wants futures that are, and a panic takes the whole bot down. Not measured.
- **Dart.** Same seam as Rust, since no full Minecraft client exists in Dart, and a third port to keep in step.
- **Azalea, a bot library in Rust, in place of mineflayer:** the only way to leave JavaScript altogether. Looked at on
  2026-12-05: actively kept up (271 commits in a year, on Minecraft 26.3 when mineflayer stopped at 26.1) but by one
  person, as a hobby (1,775 of 1,907 commits), where mineflayer has 239 contributors and fifteen years behind it. It
  supports one version of the game at a time, needs Rust nightly, and is lower level: no crafting API (raw clicks on a
  simulation of the inventory with open defects, and a recipe packet reported malformed since 1.21.2), no helper found
  for furnaces, trading or beds, a path-finder that breaks blocks but was not seen to place any, and no goal to follow
  an entity.

## Conclusion

The bot stays in TypeScript. What a player waits for is the model and the gestures, and neither is in the layers Rust
could take. The port bought memory and start-up time, and cost a second implementation to keep in step with the
first, a protocol described twice and a slower loop of decision. It becomes worth another look if mineflayer can be
replaced: the first thing to try on Azalea is the craft brick, not the walk.
