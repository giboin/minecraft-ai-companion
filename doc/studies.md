# Other bots, looked at for what the companion could take

What was taken from Azalea, and why the rest of it was not, is in `rust-port.md`. This page keeps the other studies:
what each project holds, what was taken, and what is left to look at. Licences matter: the companion is MIT, and the
desktop app ships it, so GPL code is never embedded; it may run beside the bot as a tool.

## AltoClef (MIT, archived, Minecraft 1.18.2), looked at on 2026-12-14

A Fabric mod on Baritone that tries to beat the game by tasks. No fishing, brewing, villager trade, grindstone, riding or
pets; its smithing predates the template. Its dragon fight, survival reflexes and recipes are behind ours.

Worth taking, in order (`AC/` is `src/main/java/adris/altoclef/`):

1. Spawners: it uses the blaze spawner (`AC/tasks/resources/CollectBlazeRodsTask.java`: within 32 blocks, waits within 4,
   puts out fire within 5, ignores blazes 23 up or over lava, leaves with more than 5 blazes and health under 5). Ours lit
   the spawner of the creature being hunted.
2. Food (`AC/chains/FoodChain.java`): eats at hunger 10 or health under 14; an exact fit under 15; saturation first under
   health 8; price = hunger wasted x2 + hunger left x1, rotten flesh 100.
3. Fight odds (`AC/chains/MobDefenseChain.java`): armor points and sword damage, `ceil(armor*3.6/20 + (1+damage)*0.8) + 1`;
   vulnerable at (armor <=15, health <3), (armor <10, health <10), (armor <5, health <18); 10 blocks from a creeper.
4. Junk (`AC/util/helpers/StorageHelper.java`, `AC/Settings.java`): netherrack, basalt, blackstone, soul sand and soil,
   magma, nether bricks, end stone, leaves; 64 building blocks kept; junk that is no block first, then the lower tier of
   two tools.
5. Traps and curses: a desert temple is a stone pressure plate over cut sandstone over TNT (`AC/util/helpers/WorldHelper.java`);
   loot refuses curse of binding.
6. A stronghold without the seed (`AC/tasks/movement/LocateStrongholdCoordinatesTask.java`): an eye thrown from Y>=68, a
   second one 30 blocks aside, the two lines crossed, thrown again within 10 blocks; 14 eyes for 12 frames.
7. Piglin barter for pearls (`AC/tasks/resources/TradeWithPiglinsTask.java`): golden boots, 32 gold, no hoglin within 64,
   within 72 of a piglin at work, piglins within 10, 2 s timeout per piglin.
8. Bed and spawn (`AC/tasks/misc/PlaceBedAndSetSpawnTask.java`): a bed found is slept in; else a clear 3x2x1 within 10
   blocks; sleeps from time 13000; spawn set within 8 blocks of the End portal before the fight.
9. Structure chests: a whitelist (golden apple, obsidian, flint and steel, fire charge, gold, iron, diamond, flint, golden
   boots); a ruined portal's chest only at Y>=50, not under water, within 150 blocks.

Smaller: endermen in warped forests (a habitat of `scarce.ts`), hay bales as food, items dropped in the End gone back for.
Not worth taking: the Baritone plumbing, its fall and fire chains, its dragon tasks, the bucket portal (a speedrun trick),
its recipe catalogue, the speedrun settings (an opinion about play).

Taken on 2026-12-14 (`b654d49`): 1 to 5, and the five-blazes lesson of 1 as a rule of `defense.ts` (two or more of the
prey, more than can be handled, are a danger again). Tried in game: the junk dropped a stack at a time down to six free
slots; a cursed helmet refused, a plain pair of boots put on; a tripwire across a corridor walked round (straight through
once it was gone); a zombie spawner left dark through a kill of zombies. Not tried in game: the meal chosen, the fight odds
(tests only). Mindcraft's `mineflayer-armor-manager` is no longer loaded: it put on whatever was picked up, past `armor.ts`.

Taken on 2026-12-14 (`e740e76`): 6. Two eyes thrown 40 blocks apart, their lines crossed (`engine/stronghold.ts`), the spot
noted as a landmark and thrown at again from close by; the eye that drops is picked up, thirteen asked for (twelve frames
and one to spare). Tried in game: from 300 and from 1013 blocks the spot came out 1 to 3 blocks from the true one, the
walk of 1013 blocks went through a night of fighting, and the bot crossed into the End in 8 minutes. Fixed on the way: the
lava under the frames covered first (a silverfish knocked the bot into it), a spot far under the feet reached by a
staircase that does not dig its own way back, the path-finder no longer asks for the block under the body, and mineflayer's
`findBlocks` no longer searches a section of a single block cell by cell (1.7 s to 15 ms for the frames, 160 blocks round).

Taken on 2026-12-14: 7. A gold ingot tossed to a piglin is a line of the entity uses whose `gives` is the average of the
game's draw (`knowledge.ts`), so the plan pays as many ingots as the average asks; only with piglins in sight and a piece of
gold to wear. The gesture (`compositions/barter.ts`) tosses a handful among a group rather than one ingot a piglin as AltoClef
does, waits while they hold the gold in the off hand, picks up what it wanted and the gold nobody took. Tried in game: three
piglins in a closed arena gave six pearls for twenty-two ingots in a minute. Fixed on the way: a handful tossed from too close
fell by the bot, which picked it back up and tossed it again for minutes; piglins that took the gold and walked off were not
seen holding it, and their group was left; a piglin under rock was dug down to (the walk is now on foot only); an item just
come into the world crashed the agent (`droppedItem`); golden boots handed over while idle stayed in the bags and the
piglins struck; a hoglin (40 health, hits for 8) weighed as much as two zombies and a bot in an iron chestplate fought it to
its death. Not tried in game: bartering among wild piglins on broken ground, where they mostly stand below or above the bot.

Next from this list: 8 and 9 as pieces of their own.

## Left to look at

- **Grim** (GPL-3.0, beside the bot only; read on 2026-12-14, not run): an anticheat that simulates vanilla movement
  exactly. Run on a test server, its alerts would point at every move a player's client could not make, a measure of the
  strides of `bricks/stride.ts`. 26.1 is in its alpha builds (2.3.75-*, Modrinth; issue #2553), on Paper 26.1.x, PacketEvents
  shaded in; `verbose.print-to-console` puts every flag in the server log. GPL-3.0 §2 lets it run unconveyed: nothing of it is
  copied into the bot. What it would say first, read from its code: mineflayer sends no `client_tick_end` and no
  `player_input` for forward and jump (vanilla does since 1.21.2), so `TickTimer` would flag nearly every tick and the
  simulation every jump and every walk without sprint. Those two packets are a fix of the mineflayer patch before Grim can
  measure strides at all. Then likely: digs and places from 4.5 to 5.5 blocks (`FarBreak`/`FarPlace`: the game's reach is
  4.5 from the eyes to the nearest point, `withinReach` of `blocks.ts` allows 5.5 to the centre), the look of a dig sent a
  tick after the dig (`RotationBreak`), small offsets at the surface of water (the swim patch tests the eyes, the game the
  block at y+0.9). Plan: a Paper 26.1.2 server with a Grim alpha beside the LAN world (about an hour, unverified that it takes
  the bot's 26.1 client), then the two packets (half a day), then a fixed course walked, swum and dug, each check grepped.
- **Baritone** (LGPL-3.0, ideas only): its cache of regions seen, to plan far outside the loaded chunks.
- **Schematics**: `.schem` / `.litematic` read into the `structure` of a user pattern (prismarine-schematic, MIT).
- **nether-pathfinder** (babbaj, no licence file: ask its author): elytra flight, once elytra are played.
- Not worth it: the 2b2t and Hypixel exploits (dupes, anticheat bypass, PvP cheats: against playing like a person),
  ZenithProxy (AGPL, an AFK proxy), Meteor, Wurst, Botcraft (GPL).
