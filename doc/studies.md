# Other bots, looked at for what the companion could take

What was taken from Azalea, and why the rest of it was not, is in `rust-port.md`. This page keeps the other studies:
what each project holds, what was taken, and what is left to look at. Licences matter: the companion is MIT, and the
desktop app ships it, so GPL code is never embedded; it may run beside the bot as a tool.

## AltoClef (MIT, archived, Minecraft 1.18.2), looked at on 2026-12-14

A Fabric mod on Baritone that tries to beat the game by tasks. No fishing, brewing, villager trade, grindstone, riding or
pets; its smithing predates the template. Its dragon fight, survival reflexes and recipes are behind ours.

Taken on 2026-12-14: its spawners, meals, fight odds, junk, traps and curses (`b654d49`), the stronghold found without
the seed (`e740e76`), the barter with piglins (`568278d`); a bed slept in or put down, the spawn set there (`6d91e45`).
Taken on 2026-12-15, the rest: the spawn set by a bed within 8 blocks of the End portal before the way in (`spawnBy` in
`compositions/bed.ts`, a bed in the dragon's `provisions`); endermen searched for in the warped forests once in the Nether
(`also` of a line of `scarce.ts`); a hay bale in sight as nine wheat (`GENERATED_TOO` in `game_data.ts`); what was
dropped in the End gone back for through its portal, when the bot came back to life by it (`onDeath`, `recover`).

Not worth taking: the Baritone plumbing, its fall and fire chains, its dragon tasks, the bucket portal (a speedrun trick),
its recipe catalogue, the speedrun settings (an opinion about play), the loot of structure chests (left out of the
improvements on 2026-12-14).

## Baritone (LGPL-3.0, ideas only, `eb8894d` of 2026-12-02), looked at on 2026-12-14

A client mod that walks, mines, explores, farms and builds schematics with its own A* over its own moves. The path-finder
of the companion (mineflayer-pathfinder, patched: partial paths, mending after a block change, strides) already holds
what matters of its search; the rules of `rules.ts` are stricter than its settings. LGPL: no line of it is copied.
`B/` is `src/main/java/baritone/`, `A/` is `src/api/java/baritone/api/`.

Taken, tried in game on 2026-12-15 (a bell seen in a village walked back to and taken; a second search for cactus skipping
the ground the first went over; 450 blocks walked at 4.3 a second):
1. A memory of what was seen (`B/cache/`): `compositions/sightings.ts`, kept in `bots/<name>/seen.json`. The blocks worth
   coming back to (spawners, portals and frames, beds, anvils, enchanting tables, brewing stands...) noted as each chunk
   loads, forgotten when it loads without them, the furthest dropped when a kind is full (64), and walked back to by an
   exploration for them (512 blocks at most);
   where each kind was last used (`seenLast`, in memory only before) kept there too.
2. Exploring what was not seen (`B/process/ExploreProcess.java`): the chunks a search went over with nothing in sight
   are noted for that search (its kinds), and the spiral skips the hops that end in them, after a restart too. For
   animals, which walk back in, a chunk is looked at again after twenty minutes.
3. The next leg planned before the end of the current one (`B/behavior/PathingBehavior.java`, `Favoring.java`), in the
   path-finder's patch: thirty nodes before the end of a stretch (a search that ran out of time), the next is searched
   from its end, ten milliseconds a tick, and walked on without a stop; every search for the same goal (the legs of
   `walkToColumn` included) makes the cells of the ways found before cheaper by half; the first step of the stretch is
   checked again on arrival, against the rules that go by where the body stands. `planAhead` turns it off.
   Not taken: the check of a move on unknown ground five moves ahead (the mending after a block change does it).

Smaller, taken on 2026-12-15 (half a turn of the head seen in game over four ticks, a dig under two gravel ending as
the second landed):
- The cost of a fall from the game's gravity (`A/pathing/movement/ActionCosts.java`), in the path-finder's patch: a drop
  costs most of a step and the ticks the body hangs in the air, counted in blocks walked (four blocks down cost one step
  before, as much as a step on the flat).
- A look smoothed over a few ticks (`B/behavior/LookBehavior.java`), in mineflayer's patch: a look that must be there
  (`force`) and turns wider than a tick's worth at `turnSpeed` (18 radians a second, half a turn in four ticks) is made
  over those ticks and waited for. The reflexes that aim as their target moves (a fireball, a creeper, a fall) use
  `lookNow` / `lookAtNow`, which still jump. Not the noise added to each look: it only serves to fool an anticheat.
- A dig that waits for what falls to settle (`B/pathing/movement/Movement.java`): the rule `settle` (`rules.ts`) holds a
  dig under sand or gravel until the falling block has landed, two seconds at most.
Not worth taking: the elytra flight (native, seed-driven), parkour (off by default there, refused here), the 2-bit
terrain cache to plan beyond the loaded chunks (the legs already reach 1000 blocks; worth it only if they stop doing so),
the backfill of every hole dug (no player does it), the highway goals (`GoalAxis`, `GoalStrictDirection`: 2b2t), the
farm (ours is richer), the throwaway hotbar slots, a build that covers a liquid beside a cell and goes on
(`B/process/BuilderProcess.java`: ours stops with `hazard`, which is preferred), ores stacked in a column mined from one
stand and the nearest set aside when no path reaches it (`MineProcess`: `mine.ts` already does both, by its scores and
`markUnreachable`).

## Left to look at

- **Schematics**: `.schem` / `.litematic` read into the `structure` of a user pattern, looked at on 2026-12-15.
  prismarine-schematic (MIT, 1.3.0) fails on Sponge v3 and `.litematic`, drops block entities and does not rename old
  blocks; the other readers are broken, archived or GPL / AGPL / MPL. A reader of our own over prismarine-nbt (MIT, about
  130 lines) read Sponge v1 to v3 and `.litematic` (several regions, negative sizes) without a wrong cell, a house of
  3201 blocks in 2.3 ms. Reading is not the hard part: putting each block down in its state is. Done on 2026-12-15: the place
  brick takes a state (`Shape`) and `orientation.ts` says which face to click, where and with what look (33 states of 25
  kinds of block put down right in game, the first time each); a `PlannedCell` carries its `state`, and once the names of
  a build are right the engine reads the states and breaks and puts back what stands wrong (`setStraight`). A `block`
  atom carries the state too, and `support` then only counts the neighbours behind the faces `placements` allows: stairs
  upside down wait for a block beside or over them, and with none coming are shored up there, on a cell that rests
  already; such a prop is written on the task and taken down once the build stands (`takeDown`), unless a block beside
  it would drop without it. The importer, done on 2026-12-16: `patterns/schematic.ts` reads the files, `patterns/import.ts`
  makes boxes with a `state`, parts of at most 600 cells bottom up, old names renamed, woods and colours as parameters
  (`"{wood}_stairs"`); `scripts/import-schematic.ts` and the MindServer's `import-schematic` / `list-patterns` /
  `delete-pattern` hand it over (a house of 3188 blocks: six parts, six parameters, under 2 s with the check). Seen in game
  on 2026-12-16 (a hut of 99 blocks, every state right in three headings) once three faults were fixed: the walks of a
  build dug through what it stood and climbed on dirt left in the room (the rule `work`, and what they put down is taken
  down with the props), and a bot standing in the last cells with no spot beside called the build done (it steps back
  off it, and a build is said done only when the world holds it). Decided with the player: a pattern is shared by every bot or kept for one, and the desktop app
  shows which; signs and chest contents are left out; a block standing with the wrong state is broken and put back; each material of
  the file becomes a parameter with `choices`, the file's block by default ("in oak" is the player's word).
- **nether-pathfinder** (babbaj, no licence file: ask its author): elytra flight, once elytra are played.
- Not worth it: the 2b2t and Hypixel exploits (dupes, anticheat bypass, PvP cheats: against playing like a person),
  ZenithProxy (AGPL, an AFK proxy), Meteor, Wurst, Botcraft (GPL).
