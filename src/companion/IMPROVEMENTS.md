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

## Gameplay coverage

- Going to the Nether.
- Going to the End, fight the endermen and the dragon
- Crops not grown yet: kelp (under water), the fungi and vines of the Nether, chorus (the End),
  torchflower and pitcher plant (their seeds come from a sniffer), and whatever only grows with
  bone meal (flowers, moss): the bot has no use of bone meal at all.
- Taking logs from the houses of a village: seen in a play session, nothing forbids it. A rule of
  caution, or expected?

## Swimming better

- A walk across water is slow, about 0.6 block a second: a lake 80 blocks wide takes two minutes.
- The bot wants to put some dirt to walk on water when it can, so when it's searching for dirt near shallow water it loops a lot

## World knowledge

- Option to make web requests, or to use a tool that finds structures or biomes from the seed.
  To be switched on and off from the interface.
- Knowledge, available on request, of where a resource is most likely to be found: slime in a
  swamp at full moon, or in a slime chunk if a seed reader is available; emeralds in mountains,
  or by trading; diamonds, redstone and lava from a given layer down; and so on.

## What the bot says and knows about its work

- The bot could give more relevant information about what it is doing.
- Give the bot more relevant information about its current task and its goal: task more
  micro, goal more macro.
- Required fields in patterns, and a way for the bot to ask the player questions to fill them
  before starting.

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
- The reading of a message (`triage.ts`) holds nothing when the model is not sure: set its
  threshold again from the `decision` records of real sessions, and see whether a second closed
  question (which kinds of task) would help the same way. See
  [DECISION_MODELS.md](../../DECISION_MODELS.md).
- The engine proposes, the model chooses: narrow the turn to the tasks the dry run accepts in the
  current world. Not done: a refusal tells the model what to say instead, and a task taken out of
  the schema says nothing.
