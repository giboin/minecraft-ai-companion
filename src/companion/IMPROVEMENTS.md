# Companion: observations, what to improve

What is left to do, from play sessions.


## Gameplay coverage

- The loot of a boss or of a far structure's creature (`quests.ts`) is told as a quest, and the steps the bot already does
  are offered, but the fights of the quests are not done: shulkers in an End city, evokers in a mansion, elder guardians
  under water, breezes at a trial spawner, the wither called up from its skulls, drowned for a trident. Each fight learnt
  becomes a step of its quest with a task.
- Xp farms: one the player showed (a `mark` of kind `xp_farm`) is used, none is built. The bot could make one itself from a
  spawner it found (a dark room the mobs are led out of to a drop that leaves them one blow from death) or in the End (a
  platform endermen spawn on, a drop or a gap they are struck through), and mark it.
