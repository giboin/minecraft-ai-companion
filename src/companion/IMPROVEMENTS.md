# Companion: observations, what to improve

Notes from play sessions, not yet worked on.

## Gameplay coverage

- Test nether wart farming.
- Going to the Nether.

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

- Required fields in patterns, and a way for the bot to ask the player questions to fill them
  before starting.

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
- Decision models ("System One" models such as Jev) to choose tasks: the engine proposes what is
  feasible, the model chooses, with a confidence signal. See
  [DECISION_MODELS.md](../../DECISION_MODELS.md).
