# Companion: observations, what to improve

What is left to do, from play sessions.

## Gameplay coverage

- Going to the Nether.
- Crops not grown yet: kelp (under water), the fungi and vines of the Nether, chorus (the End),
  torchflower and pitcher plant (their seeds come from a sniffer), and whatever only grows with
  bone meal (flowers, moss): the bot has no use of bone meal at all.
- Dark and pale oak: sown as squares of four, and sown back as such when felled; the sowing back
  was not seen in game yet (one dark oak felled, the gesture cut short before it). Two of them that
  touch count as one giant (more than 64 logs), which is felled log by log and not sown back. The
  top logs of a tall one are out of reach from the ground and are left hanging: nothing pillars
  up to them. Its leaves, seven blocks up, are slow to break (five seconds of path search each).
- `giant_tree` (four saplings in a square: jungle, spruce, dark oak). The pale oak is not among
  its choices, older versions of the game not knowing it. A giant felled is past 64 logs: it is
  not seen through to the end, nor sown back.
- `fell_and_replant` asks for four logs a tree, so three oaks may come down as two. When the
  leaves of a tree give no sapling, the search goes on through the leaves of the trees around,
  and cuts into their trunks on the way.
- Asked for a giant tree "a bit further", the model put it right on the saplings just planted
  (`"site":"exact"` at the place they had become), and sent the same task again on the report.
- Taking logs from the houses of a village: seen in a play session, nothing forbids it. A rule of
  caution, or expected?

## Known faults

- A walk across water is slow, about 0.6 block a second. It is no longer silent: the watchdog
  says `long_walk` every minute it lasts, with the distance covered.
- The collect plugin walks at a dropped item with no end when it cannot be reached: seen with a
  log fallen under the rest of its trunk, a path found and computed again on every tick with no
  stride taken. Not explained. Felling now leaves such a drop after 8 seconds.
- A build written by the model itself (not a pattern) is still only checked for its blocks before
  it is promised: what the place refuses (too bright, no ground) is found out once the task is on.
- The light the chunk came with is no longer read for the sky, which is worked out from the
  blocks; `penning` in `rules.ts` (is this fence in the open?) and `compositions/tunnel.ts`
  still read it.
- A debug command sent right after a restart was once handled twice, by the command and by the
  model: `!do giant_tree` gave two builds.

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
- Required fields in patterns, and a way for the bot to ask the player questions to fill them
  before starting.

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
- Decision models ("System One" models such as Jev) to choose tasks: the engine proposes what is
  feasible, the model chooses, with a confidence signal. See
  [DECISION_MODELS.md](../../DECISION_MODELS.md).
