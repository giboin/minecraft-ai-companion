# Other bots, looked at for what the companion could take

What was taken from Azalea, and why the rest of it was not, is in `rust-port.md`. This page keeps the other studies:
what each project holds, what was taken, and what is left to look at. Licences matter: the companion is MIT, and the
desktop app ships it, so GPL code is never embedded; it may run beside the bot as a tool.

## AltoClef (MIT, archived, Minecraft 1.18.2), looked at on 2026-12-14

A Fabric mod on Baritone that tries to beat the game by tasks. No fishing, brewing, villager trade, grindstone, riding or
pets; its smithing predates the template. Its dragon fight, survival reflexes and recipes are behind ours.

Taken on 2026-12-14: its spawners, meals, fight odds, junk, traps and curses (`b654d49`), the stronghold found without
the seed (`e740e76`), the barter with piglins (`568278d`); a bed slept in or put down, the spawn set there (`6d91e45`).
Left to take: the spawn set by a bed within 8 blocks of the End portal before the fight
(`src/main/java/adris/altoclef/tasks/misc/PlaceBedAndSetSpawnTask.java`), endermen in warped forests (a habitat of
`scarce.ts`), hay bales as food, items dropped in the End gone back for.

Not worth taking: the Baritone plumbing, its fall and fire chains, its dragon tasks, the bucket portal (a speedrun trick),
its recipe catalogue, the speedrun settings (an opinion about play), the loot of structure chests (left out of the
improvements on 2026-12-14).

## Baritone (LGPL-3.0, ideas only, `eb8894d` of 2026-12-02), looked at on 2026-12-14

A client mod that walks, mines, explores, farms and builds schematics with its own A* over its own moves. The path-finder
of the companion (mineflayer-pathfinder, patched: partial paths, mending after a block change, strides) already holds
what matters of its search; the rules of `rules.ts` are stricter than its settings. LGPL: no line of it is copied.
`B/` is `src/main/java/baritone/`, `A/` is `src/api/java/baritone/api/`.

Worth taking, in order:

1. A memory of what was seen (`B/cache/CachedChunk.java`, `ChunkPacker.java`, `CachedWorld.java`). Each chunk packed on
   load and before unload, on a background thread: the positions of the blocks worth coming back to (chests, furnaces,
   spawners, portals and frames, beds, anvils, enchanting tables, brewing stands, heads and skulls, the dragon egg...),
   saved per region of 32x32 chunks, never expired; a position in a loaded chunk is checked against the world before
   use (`MineProcess.prune`). Ours keeps landmarks the player, a pattern or the bot made, and `seenLast` (`shared.ts`),
   in memory only, one spot per kind and only once used. Ores are not kept by Baritone either.
2. Exploring what was not seen (`B/process/ExploreProcess.java`): rings of chunks round a start, the ten nearest not yet
   in the cache as one composite goal, the rings already done not scanned again. Ours spirals blindly in hops of 40
   blocks, over ground it may have walked: the set of chunks seen (item 1) is the filter.
3. The next leg planned before the end of the current one (`B/behavior/PathingBehavior.java`): with less than 150 ticks
   left, the next segment is searched from its end in the background and spliced on; the previous path is favoured
   (cost x0.5 on its cells, `B/utils/pathing/Favoring.java`) so two plans do not undo each other; a move planned on
   unknown ground is checked 5 moves ahead and the path dropped if it costs 10 more than planned. Ours stops at each
   leg of `walkToColumn`, plans again, and may turn back.
4. A fall with a water bucket as a move of the path (`B/pathing/movement/movements/MovementDescend.java`): up to 20
   blocks, the water poured on landing. Ours has the reflex (`fall.ts`) but the path-finder never drops more than 3.

Smaller: the cost of a fall from the game's gravity (`A/pathing/movement/ActionCosts.java`, ticks as the unit), a look
smoothed over a few ticks with a little noise (`B/behavior/LookBehavior.java`), a dig that waits for a falling block to
settle (`B/pathing/movement/Movement.java`).
Not worth taking: the elytra flight (native, seed-driven), parkour (off by default there, refused here), the 2-bit
terrain cache to plan beyond the loaded chunks (the legs already reach 1000 blocks; worth it only if they stop doing so),
the backfill of every hole dug (no player does it), the highway goals (`GoalAxis`, `GoalStrictDirection`: 2b2t), the
farm (ours is richer), the throwaway hotbar slots, a build that covers a liquid beside a cell and goes on
(`B/process/BuilderProcess.java`: ours stops with `hazard`, which is preferred), ores stacked in a column mined from one
stand and the nearest set aside when no path reaches it (`MineProcess`: `mine.ts` already does both, by its scores and
`markUnreachable`).

## Left to look at

- **Schematics**: `.schem` / `.litematic` read into the `structure` of a user pattern (prismarine-schematic, MIT).
- **nether-pathfinder** (babbaj, no licence file: ask its author): elytra flight, once elytra are played.
- Not worth it: the 2b2t and Hypixel exploits (dupes, anticheat bypass, PvP cheats: against playing like a person),
  ZenithProxy (AGPL, an AFK proxy), Meteor, Wurst, Botcraft (GPL).
