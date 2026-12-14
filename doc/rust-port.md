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

## Azalea's path-finder alone, inside Node (looked at on 2026-12-14)

The narrower question: keep mineflayer, and take only the search for a way from Azalea (MIT, `azalea/src/pathfinder`,
about 6,000 lines), compiled to WebAssembly as the seed tools are, behind `bricks/move.ts`.

- **It would come out.** The search reads the world through four bit sets per section of 16³ (passable, solid,
  standable, water) and a block's state for the price of breaking it. Those sets can be filled on the Node side from
  mineflayer's own blocks, which also leaves aside Azalea's one version of the game at a time. What does not come out:
  each move bundles its search with its execution (`MoveData.execute`, events of its ECS), so about 3,500 lines would
  be forked and rewritten, then kept in step by hand. Building needs Rust nightly; running would not.
- **It does less than what it would replace.** Its moves are walk, ascend, descend, diagonal, dig down and parkour of
  one to three blocks. It breaks blocks on the way but places none: no tower, no bridge, where `DETERMINED`,
  `DROWNING` and the way back up count on mineflayer-pathfinder's.
- **The rules would have to be said twice.** Of the 26 rules of `rules.ts`, about thirteen shape the walk through
  mineflayer-pathfinder's `Movements`: by wrapping it (`getNeighbors`, `getMoveDown`) or by a JavaScript function called
  for each block weighed (`exclusionAreasBreak`, `exclusionAreasStep`). A search in WebAssembly calling back into JavaScript for each block
  meets the cost of the bridge measured above; turned into data instead, the rules would no longer go through the one
  door of the hands.
- **The search is not where the walks fail.** In the 7,708 walks of the journals (2026-11 to 2026-12-14): 6,597 reached
  their goal, 696 ended in "No path to the goal!", in 51 ms at the median and 160 ms at the ninth decile, and none ran
  into the 5 s the search is allowed. The search gives its answer quickly; when it says there is no way, the cause is
  what the movements or the goal allow, which a faster search would not change. 365 of the 696 came from one afternoon
  (2026-12-09): the bot on the crown of a spruce, which the rules of then left no way down from (fixed on 2026-12-11,
  kept by a test of `walk.test.ts`), the collect plugin's `GoalLookAtBlock` failing every 50 ms between two tries.
  91 walks stood still, and the slow climb up a jungle trunk of `IMPROVEMENTS.md` is a walk under way: both are the
  execution, not the search.

What was worth taking was ported rather than linked (2026-12-14):

- `execute/simulation.rs` became `bricks/stride.ts`: at each node reached on land, prismarine-physics is run ahead
  towards a node up to 20 further, sprint and jump timings tried, and the quickest run that hits nothing, falls
  little and can go on to the next node is held. Off the path every cell the body overlaps is weighed as the
  path-finder weighs a step, so a rule's price on a cell keeps the stride off it (the reason mineflayer-pathfinder's
  own shortcut was off). In `walk.test.ts`, a slanting walk of 20 blocks by 8: 68 ticks against 89, 3 turns against 16.
- `execute/patching.rs` went into the path-finder (`patches/mineflayer-pathfinder`): a block that changes near the path
  no longer throws it away. The path is checked node by node with the moves the search would make now, a node
  reached less cheaply than planned counting as cut off; a path that holds is kept, a cut is searched round over 20
  nodes. Before, every block dug on the way had the whole way thought out again.

Tried in game on 2026-12-14 (26.1, a LAN world): a walk of 33 blocks on a slant over grass and snow, there and back
twice, took 5.6 to 6.2 s in strides against 9.4 to 10.8 s node by node; a stride was looked for 33 times, in 2.9 ms on
average and 11.2 ms at most. Felling a spruce from its crown went through without a walk that found no way. The same
tries showed the bot left on top of its own pillar of earth: `footing` let the hands dig it down but told the
path-finder of trees only (fixed, `walk.test.ts`).

## Conclusion

The bot stays in TypeScript. What a player waits for is the model and the gestures, and neither is in the layers Rust
could take. The port bought memory and start-up time, and cost a second implementation to keep in step with the
first, a protocol described twice and a slower loop of decision. It becomes worth another look if mineflayer can be
replaced: the first thing to try on Azalea is the craft brick, not the walk.
