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
- Taking logs from the houses of a village: seen in a play session, nothing forbids it. A rule of
  caution, or expected?


## Gameplay coverage

- The End after the kill: the end gateway (an ender pearl thrown through it) to the outer islands, the cities and their
  elytra and shulkers. Up to the kill and the egg it is played (fight and egg tried live in one session, the way there
  before it). Torches are not among the provisions of the trip: without one the egg is refused in the End (no wood there).
- Beds in the overworld: the bot never sleeps nor sets its spawn. A bed it carries could be put down and slept in at
  night (no monster close, the place lit or walled), which also makes it come back there after a death.

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
