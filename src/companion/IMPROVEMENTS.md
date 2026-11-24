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

## Swimming better

- A swim is two blocks a second, the pace of a player who holds the jump key. Sprinting in the
  water changes nothing (measured: 2.5 against 2.3 blocks a second), `prismarine-physics` has no
  swimming pose. Fork it (or patch it) to give the bot the fast swim of the game: the body goes the
  way it looks, up and down included. The path-finder then has to aim in height and start the
  sprint in water, and the server has to accept the positions sent (to be tried first).
- The bot dives and comes back up, but a way under water is not measured against its breath: a
  long one is cut by the reflex that surfaces, then taken up again.
- A walk told to keep out of the water (`swim: false`, exploring) counts each stroke twenty times
  dearer: in open water the path-finder then gives its way in short stretches.
- A boat in the pack is rowed across a long stretch of water (six blocks a second against two;
  245 blocks of sea in 48 s, and 74 s through a field of islets and round a wall sixty blocks
  long), on a `goto`, a `come`, an exploring hop and the walks of mining, farming and using an
  item (`compositions/sail.ts`, brick 18 `row`). Without a boat, one is made when the way saved is
  40 blocks or more and the pack holds the planks and a table is carried or near. Not done:
  - the walks of Mindcraft's own skills (collecting a block, following a player) swim as before;
  - steering round a mob met on the way: the route is worked out over the water in view, and a
    boat stopped by rock it clipped is set going again from where it is;
  - the rider sitting still while it rows (no paddling, the boat does not tilt);
  - rivers narrower than the boat's width plus a cell each side;
  - the exploring hop and the walks of mining and farming were not tried in the game, only the
    `goto`, with a boat in the pack and with planks and a table.

## World knowledge

- Option to make web requests, or to use a tool that finds structures or biomes from the seed.
  To be switched on and off from the interface.
- Knowledge, available on request, of where a resource is most likely to be found: slime in a
  swamp at full moon, or in a slime chunk if a seed reader is available; emeralds in mountains,
  or by trading; diamonds, redstone and lava from a given layer down; and so on.

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
- The reading of a message (`triage.ts`) holds nothing when the model is not sure: set its
  threshold again from the `decision` records of real sessions, and see whether a second closed
  question (which kinds of task) would help the same way. See
  [DECISION_MODELS.md](../../DECISION_MODELS.md).
