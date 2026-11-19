# Companion: observations, what to improve

Notes from play sessions, not yet worked on.

## Gameplay coverage

- Going to the Nether.
- Crops not grown yet: kelp (under water), the fungi and vines of the Nether, chorus (the End),
  torchflower and pitcher plant (their seeds come from a sniffer), dark and pale oak (four saplings
  in a square), and whatever only grows with bone meal (flowers, moss): the bot has no use of bone
  meal at all.
- `fell_and_replant` asks for any sapling, then any wood: in a mixed forest the sapling found may
  not be of the tree felled, and that tree is then not sown back.
- Taking logs from the houses of a village: seen in a play session, nothing forbids it. A rule of
  caution, or expected?

## Known faults

- Adrift in water: twice, set down in open water with a build to do, the bot travelled hundreds of
  blocks with no gesture traced, and once did not obey `!stop` (the process was killed). Not
  reproduced after a reload. The watchdog now warns `adrift`, with the gesture under way and the
  keys held: read that context the next time it happens.
- A field asked for under water ends as "no nether wart is growing around here, a field has to be
  sown first": the wrong reason for the building of that very field.
- Mushrooms: the light the bot reads is the one the game sent with the chunk, stale after digging
  or building nearby. It may take a cell for dark that the game finds too bright (said as
  `too_bright` once the game has refused), or the other way round.
- A build is not dry-run cell by cell before it is promised, only its blocks are: what the place
  itself refuses (too bright, water) is found out once the task is on.
- With no memory of a field that stands right there (memory wiped, or a field the player made),
  the model sows a second one before harvesting.
- A report turn may hand over what was just obtained (the model often forgets the `give` of a
  "get me"): on a plain "get", it could toss what it was meant to keep. Not seen in the trials.

## World knowledge

- Option to make web requests, or to use a tool that finds structures or biomes from the seed.
  To be switched on and off from the interface.
- Knowledge, available on request, of where a resource is most likely to be found: slime in a
  swamp at full moon, or in a slime chunk if a seed reader is available; emeralds in mountains,
  or by trading; diamonds, redstone and lava from a given layer down; and so on.

## What the bot says and knows about its work

- The bot could give more relevant information about what it is doing.
- Give the bot more relevant information about its current task and its goal: the task is very
  micro, the goal very macro.

## Patterns

- User patterns have no folder of their own: only the built-in library is loaded
  (`DEFAULT_LIBRARY`), so `fell_and_replant` sits there for now.
- Required fields in patterns, and a way for the bot to ask the player questions to fill them
  before starting.

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
- Decision models ("System One" models such as Jev) to choose tasks: the engine proposes what is
  feasible, the model chooses, with a confidence signal. See
  [DECISION_MODELS.md](../../DECISION_MODELS.md).
