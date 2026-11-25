# Companion: observations, what to improve

What is left to do, from play sessions.

## Resuming: the chests and the seed explorer

Two features were built in one long session (see `git log`, commits from "chests remembered" to "a dungeon is gone down
to only at the height the player gives"). What they are, how to run them, what was checked and what was not.

**Chests** (`chests.ts`, `memory.ts`, `engine/operators.ts` `take`/`store`, `compositions/guard_store.ts`): the bot keeps
what each chest held when it last opened it (`companion.json`: `containers`, `ender`, `rules`), fetches from them when a
plan needs an item, stores into any remembered chest (ender chests share one inventory). Tasks `reserve` (rules on what may
be taken: an item, a place, or both) and `take` (the player points at a chest: look inside, or take from it, whatever the
rules say) are the player's word only: a pattern may not send them. Switch `bot_takes_from_chests` in the interface.

**Seed explorer** (`seed.ts` slime chunks in JS, `seed_wasm.ts` loader, `wasm/seedtools` the module, task `locate`): needs
`seed_tools` on and the seed in `world_seed` (the server never tells it: `/seed`). `locate` finds slime chunks, 20 kinds
of structure, strongholds, mineshafts and dungeons; `go` walks to the column (never to a made-up height); `y` goes down to
it. A dungeon is an estimate, and `Progress` says so in a line of its own (`progress_lines.uncertain`).

How to run it:

- `npm run check`, `npm test` (429 tests, a few seconds). The module is `src/companion/seedtools.wasm`, kept in the repo:
  running the bot needs no Rust. Rebuilding it: `scripts/build-seed-wasm.sh` (Rust with the `wasm32-wasip1` target; it
  downloads a pinned wasi-sdk into `wasm/seedtools/.toolchain`, git-ignored). The C comes from the Conflux fork of
  cubiomes, see `wasm/seedtools/vendor/cubiomes/VENDORED.md` and `wasm/seedtools/README.md` (how it is built, the figures).
- Live test world: seed `889631183908453648`, Java 26.1. To try the seed in game: turn `seed_tools` on and set `world_seed`
  in `settings.js` for the run, put them back after. Follow the `live-test` skill, with a copy of `bots/andy/` kept to put back.
- Checking positions against the game: `node scripts/scout.ts run "/execute positioned X 0 Z run locate structure minecraft:village"`
  (from a spot that is ours, the game answers "0 blocks away" when the structure is real). Real spawners:
  `node scripts/scout.ts find "^spawner$" --radius 150` around the bot (a square; the scout only sees loaded chunks).

Checked against the game: villages, outposts, jungle temples, ruined portals, ancient cities, mineshafts (8 of 8),
the nearest stronghold, nether fortresses and bastions (4 of 4 each) and end cities (3 of 3, after the fix that adds the terrain test),
and that monuments, trial chambers, desert pyramids and shipwrecks exist where given, all in
26.1 and in the overworld; dungeons on 42 real rooms (58% of what is shown is a room, 74% of the rooms are shown); slime chunks
against cubiomes (not against the game). The bot asked in chat in French: village, stronghold, slime chunk, monument,
mineshaft, dungeon, and walked to a village, a mineshaft, a slime chunk.

**Not checked, in the order to do it:**

1. The interface: its data path was checked with the same socket messages the form sends (`get-settings`, `set-agent-settings`: the three
   settings come with their defaults, and a seed sent as text turns the tools on after the restart of the agent). Not checked: the form
   as drawn in a browser. A seed written as a number in `settings.js` loses digits (JS): the agent refuses it and says so.
2. The chests in game: storing, fetching, a chest the bot never saw (`take`), ender chests, a double chest, `reserve`,
   the switch. Only tried on `fake_game.ts`.
3. Versions other than 26.1. Checked against the data of the game: the placement of every kind (salt, spacing, range) in the
   jars of 26.1 and 26.3, 19 of 19 once the buried treasure is left out (`scripts/check-seed-config.mjs <jar> <version>`), and
   the order of features behind the dungeons, the same in 26.3. Not checked: 26.2 (no jar here), the mapping of 1.21.5 to
   1.21.11 to the fork's versions (a guess), anything older, the terrain and biomes in 26.3 (the dungeon figures are 26.1's).
   Slime chunks against chunkbase.com (needs a browser: a list was given to the user to compare).
4. Going down to a dungeon with `y` (digging down in the game); a seed typed as words rather than a number; the
   biomes of the fork (only its structures were compared).
5. A structure asked for in a version that lacks it can reach an `exit()` of the library: never triggered, not known
   whether it would end the module or the bot.

**Not done:** the planner does not use the seed (carrots do not send the bot to a village, slime balls to a slime
chunk); no search for a biome; no depth for structures other than dungeons; dungeons miss about one room in four (the
aquifers and other structures are not modelled); `uncertain` is in English; the model sends `go: true` on plain
questions, which is why a height is needed to dig.

Pitfalls met: the shell is zsh (unquoted variables are not split: build argument lists in Python or `bash -c`); the
auto-mode classifier refuses to run third-party code that was not reviewed (an agent reviewed the fork before it was
run); never `/tp` the bot to a height inside rock (it suffocated); a goal with a made-up height makes the path-finder
stand still (see the `locate` task); the module needs `-fwrapv` or slime chunks come out wrong.

## Known faults
- `giant_tree` (four saplings in a square: jungle, spruce, dark oak): the pale oak is not among
  its choices, older versions of the game not knowing it.
- Felling a big jungle tree by hand: seen in a play session, four logs took ten minutes, one walk
  to a log up the trunk lasting more than six (`long_walk`, then `no_progress`). Walks of five
  seconds to each log up there were already in older sessions.
- A gallery over a hollow: the floor is put down, dug out and put down again one block lower
  before the bot steps on. It gets across, with a wasted gesture.
- Light under slabs, stairs, tilled earth and paths: they count as rock, the game data calling them
  clear while they stop light by their full faces only. Beside one of them the bot may find a cell
  a little darker than it is.
- A block nobody finds lying around (a skeleton skull, a shulker box) is looked for on foot: the
  game data only says that breaking one gives it, so the plan is to explore until one is in sight.
  `scarce.ts` covers what the Nether and the End alone hold, not what is only ever crafted or dropped.
- Asked for a netherite ingot, the refusal is right (the Nether) and names the wrong thing: gold
  nuggets, which this world has, where ancient debris is what is missing. The planner reports the
  branch it got stuck on last.

## Gameplay coverage

- Going to the Nether.
- Going to the End, fight the endermen and the dragon
- Crops not grown yet: kelp (under water), the fungi and vines of the Nether, chorus (the End),
  torchflower and pitcher plant (their seeds come from a sniffer), and whatever only grows with
  bone meal (flowers, moss): the bot has no use of bone meal at all.
- Taking logs from the houses of a village: seen in a play session, nothing forbids it. A rule of
  caution, or expected?
- Chests only show their content once opened: the bot knows a chest it never opened is there (when it built it), not what it holds. The player can point it at one (`take`). Whether it should look into the chests it passes, with the player's leave, is open.

## World knowledge

- [need tools]Option to make web requests. To be switched on and off from the interface (the seed explorer already is).
- The biomes of the seed engine (the Conflux fork of cubiomes) were not compared with the game; `CC-Odin/cubiomes` claims such a
  check against the 26.3 server and found Conflux's base off in 0.8% of cells. To compare if a structure that needs a biome is wrong.
- Dungeons: the figures and what is not modelled are in `wasm/seedtools/README.md`. Only the overworld of 26.x: the order of the
  features was read from the game of that version only.
- Knowledge, available on request, of where a resource is most likely to be found: slime in a
  swamp at full moon, or in a slime chunk if a seed reader is available; emeralds in mountains,
  or by trading; diamonds, redstone and lava from a given layer down; and so on.

## Determinism and AI

- Use tools (can extend memory for chests for example, can call an other llm to code complex patterns, can search for info on wiki or seed explorer, ...) 
- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
