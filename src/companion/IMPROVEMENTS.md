# Companion: observations, what to improve

What is left to do, from play sessions.


## Gameplay coverage

- Drops of creatures that only live in a structure (a shulker's shell, an evoker's totem, a trident from a drowned) are
  refused: those creatures are not among the huntable ones, so a shulker box cannot be had.
- Xp farms: one the player showed (a `mark` of kind `xp_farm`) is used, none is built. The bot could make one itself from a
  spawner it found (a dark room the mobs are led out of to a drop that leaves them one blow from death) or in the End (a
  platform endermen spawn on, a drop or a gap they are struck through), and mark it.

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
- Some chat messages are sent from the engine, so it doesn't adapt to the context or the user language. the engine should
  send an event to the llm in those cases so that only the llm talks to the user. In such cases, the llm should probably
  be contrained so that it can't do anything else than talking (unless it unlocks some potential I didn't see?)
