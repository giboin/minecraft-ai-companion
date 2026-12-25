# Companion: observations, what to improve

What is left to do, from play sessions.


## Gameplay coverage

- Quests of `quests.ts` are told and their known steps offered, but the steps below are not done; each one learnt becomes a
  step with a task in its quest:
- Shulker shell: the shulkers of an End city are shot from a stand found around each, and their bullets struck, but those up a
  tower's shaft are out of reach: the path-finder knows no way up its spiral of slabs past the top of the ladder (measured: one
  kill in seven minutes in a city of sixteen, against one in forty seconds for those on the ground).
- Totem of undying, from a woodland mansion: walk its rooms and fight its evokers (fangs, vexes through walls) and vindicators
  (the raid called with an ominous bottle is done).
- Wither rose: a creature killed by the wither. The wither is built and fought (`compositions/wither.ts`), but nothing is led
  to die by it while it lives.
- Wet sponge: get into an ocean monument under water and fight its three elder guardians (mining fatigue, beams, breath).
- Heavy core: the trial chambers are walked to only from the seed's locate, and a vault out of reach (behind a door, up a shaft) is left: the bot could find its way there as the player does.
- Dragon's breath: bottled at the edge of the clouds its fireballs leave (`compositions/bottle.ts`, the `bottle` operator),
  never tried in game: whether the bot stands where the game fills a bottle without the breath hurting it, and whether the
  dragon strafes it often enough on the island.
