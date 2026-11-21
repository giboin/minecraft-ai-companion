# Companion: observations, what to improve

What is left to do, from play sessions.

## Known faults
- `giant_tree` (four saplings in a square: jungle, spruce, dark oak): the pale oak is not among
  its choices, older versions of the game not knowing it.

## Gameplay coverage

- Going to the Nether.
- Going to the End, fight the endermen and the dragon
- Crops not grown yet: kelp (under water), the fungi and vines of the Nether, chorus (the End),
  torchflower and pitcher plant (their seeds come from a sniffer), and whatever only grows with
  bone meal (flowers, moss): the bot has no use of bone meal at all.
- On the report of a pattern done, the model often sends the same `do` again. It is dropped (a
  report turn starts nothing), but it says the prompt's "say it is done and wait" does not hold.
- Taking logs from the houses of a village: seen in a play session, nothing forbids it. A rule of
  caution, or expected?

## Handling light better

The game sends the light of a block once, with its chunk. A roof built or a ceiling dug out after
that never reaches the bot: the light it holds is the one from before.

- The light of the sky and of the torches around is now worked out from the blocks as they are
  (`lightAround`), which is what planting mushrooms reads. The light a block gave when its chunk
  came is still trusted there: a light source taken away since then leaves a cell that looks lit.
- Two places still read the stale light of the sky directly: `penning` in `rules.ts`, which tells
  a fence in the open (a pen) from one deep in a mine, and `compositions/tunnel.ts`, which decides
  whether it is dark where the bot digs.
- Leaves count as a roof in the bot's reckoning, while the game lets some light through them: under
  a tree the bot finds it a level or two darker than it is.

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
- Decision models ("System One" models such as Jev) to choose tasks: the engine proposes what is
  feasible, the model chooses, with a confidence signal. See
  [DECISION_MODELS.md](../../DECISION_MODELS.md).
