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

- The fast swim of the game is there (`patches/prismarine-physics+1.11.1.patch`, and the water
  branch of the path-finder): sprinting in water drags less (1.9 blocks a second by stroke, 3.6
  sprinting, in the physics), and a body that swims, sprinting with the head under water, goes the
  way it looks, so the path-finder aims its pitch at the next point. A hungry bot (food 6 or less)
  strokes, as the server would not let it sprint. The server never heard of a sprint on 1.21.6:
  mineflayer sent action 3, which that version renumbered to a horse jump (patched in
  `patches/mineflayer+4.39.0.patch`, the names are sent). With it the game puts the bot in the
  swimming pose (seen from a second client: flags 24, pose 3). The pose needs the head in the
  water, so on the surface the path-finder keeps the eyes just under it (a body bobbing with the
  jump key held never swims) and sets the jump key once per tick (pressing it, even for an
  instant, queues an impulse). Not done: the swimming hitbox (0.6 high, to pass a one-block gap),
  the physics keeps the standing one. The bot also flickers into the sneaking pose (flags 2, pose 5)
  now and then, not looked into.
- Breath is measured against the way up (`bricks/breath.ts`): the bar less the bubbles the climb to
  the air costs (a ceiling counts as a dozen blocks), so a deep dive surfaces earlier and a shallow
  one later (the reflex is at 6 of that, not 10 of the bar). The path-finder works out the same
  reserve itself (the climb plus seven bubbles: swimming under the surface spends the breath, and the margin keeps
  the bar above the engine's reflex and the watchdog's warning), comes up sprinting when it is spent and stays up
  till the bar is nearly full, but only where the column overhead is open water: under rock it
  keeps to the path. A fixed level (12) made a dive to 14 blocks come up as it reached the bottom,
  again and again (137 s; 7 s once the reserve was the climb). Paths keep to the surface and dive
  at the end (`submergedCost` 3; 6 left the bot at a dead end of a partial path). In the game: 50
  blocks of surface in 15 s, a dive of 14 blocks and 8 across in 7 s, no drowning warning. Kelp
  counts as water for the dive.
  Not done: a way under water is still not measured against its breath when it is planned; it is
  cut by the reflex, then taken up again.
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
