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

- Blazes: the bot hides behind a block from them, drinks a potion of fire resistance it carries, raises a shield it wears
  and strikes the ones that come close (seen in play, two blazes, health 19 of 20). It does not brew the potion, craft a
  shield or fetch either: the player hands them over. With neither, it still dies to two of them in the open.
- Exploring the Nether, one death seen once in a lava sea (x 265, y 29, z -196, after a hop that ended on a cliff over it):
  the cause was not found, and a second run over the same ground went well.

## Gameplay coverage

- Going to the End, fight the endermen and the dragon
- Crops not grown yet: kelp (under water), the fungi and vines of the Nether, chorus (the End),
  torchflower and pitcher plant (their seeds come from a sniffer), and whatever only grows with
  bone meal (flowers, moss): the bot has no use of bone meal at all.
- Taking logs from the houses of a village: seen in a play session, nothing forbids it. A rule of
  caution, or expected?
- Chests only show their content once opened: the bot knows a chest it never opened is there (when it built it), not what it holds. The player can point it at one (`take`). Whether it should look into the chests it passes, with the player's leave, is open.

## World knowledge

- Knowledge, available on request, of where a resource is most likely to be found: slime in a
  swamp at full moon, or in a slime chunk if a seed reader is available; emeralds in mountains,
  or by trading; diamonds, redstone and lava from a given layer down; and so on.

## Determinism and AI

- Use tools (can extend memory for chests for example, can call an other llm to code complex patterns, can search for seed explorer, ... (the wiki is done: `reference.ts`)) 
- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
