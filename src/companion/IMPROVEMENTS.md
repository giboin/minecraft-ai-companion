# Companion: observations, what to improve

What is left to do, from play sessions.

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
- Chests only show their content once opened: the bot knows a chest it never opened is there (when it built it), not what it holds. Whether it should look into the chests it passes, with the player's leave, is open.

## World knowledge

- The seed engine is cubiomes of Cubitect, which stops at 1.21.3 (last commit 2024-11-10): the game here is 26.1,
  and chunkbase.com goes up to 26.3. Forks of it carry 26.x: `CC-Odin/cubiomes` (4 commits over Cubitect's, from
  `nsyout/cubiomes`: biome trees generated from the game's own data, README claims a check against the 26.3 server
  on 5 seeds, made with AI help by its own label) and `Conflux-Union/cubiomes` (159 commits, GPU code, `xpple`
  among the authors). None was run yet: to compare against the game before switching the vendored copy.
- Dungeons (monster rooms): the attempts are exact (4 of 4 real spawners found among them) but a seed cannot tell which
  attempt becomes a room: that needs the terrain and its caves. Nearly all of the fourteen attempts a chunk are empty.

- [need tools]Option to make web requests, or to use a tool that finds structures or biomes from the seed.
  To be switched on and off from the interface.
- Knowledge, available on request, of where a resource is most likely to be found: slime in a
  swamp at full moon, or in a slime chunk if a seed reader is available; emeralds in mountains,
  or by trading; diamonds, redstone and lava from a given layer down; and so on.

## Determinism and AI

- Use tools (can extend memory for chests for example, can call an other llm to code complex patterns, can search for info on wiki or seed explorer, ...) 
- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
