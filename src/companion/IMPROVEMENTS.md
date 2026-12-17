# Companion: observations, what to improve

What is left to do, from play sessions.

## Known faults
- Drops of creatures that only live in a structure (a shulker's shell, an evoker's totem, a trident from a drowned) are
  refused: those creatures are not among the huntable ones, so a shulker box cannot be had.
- Walks under a jungle tree often stop for 12 s standing in a vine ("stood still in vine"): the path-finder climbs vines,
  and the body stays put on one. Cause not found; the walk is given up and the next log tried, so the felling goes on.

## Gameplay coverage

- Xp farms: one the player showed (a `mark` of kind `xp_farm`) is used, none is built. The bot could make one itself from a
  spawner it found (a dark room the mobs are led out of to a drop that leaves them one blow from death) or in the End (a
  platform endermen spawn on, a drop or a gap they are struck through), and mark it.

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
