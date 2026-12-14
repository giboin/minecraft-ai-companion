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
- Xp farms: one the player showed (a `mark` of kind `xp_farm`) is used, none is built. The bot could make one itself from a
  spawner it found (a dark room the mobs are led out of to a drop that leaves them one blow from death) or in the End (a
  platform endermen spawn on, a drop or a gap they are struck through), and mark it.
- Beds in the overworld: the bot never sleeps nor sets its spawn. A bed it carries could be put down and slept in at
  night (no monster close, the place lit or walled), which also makes it come back there after a death.
- Potions: only a potion of fire resistance that is carried is drunk (`compositions/potion.ts`). Nothing is brewed:
  no brewing stand, no nether wart grown for it, no water breathing before the sea or a monument.
- Trade: villagers are only sold to (`emeraldFor` in `knowledge.ts`, nine items for an emerald). Nothing is bought
  with the emeralds: tools, enchanted books, ender pearls from a cleric, food.
- Netherite: ancient debris is dug in the Nether, but nothing turns it into scrap, ingots and an upgrade of a diamond
  tool at a smithing table (the template included). The climb from wood to the best gear stops one step short.
- Worn tools: an anvil repairs a tool when the player asks (`combine`), but nothing is repaired or replaced unasked before
  it breaks, and there is no grindstone. A player looks after their gear.
- Fishing: the rod is not used. `validate.ts` names fishing only to refuse what comes from it. An early food, and the
  usual way to a name tag or a saddle.
- Loot of structures: `take` is only for a chest the player points at. The chests of villages, shipwrecks, temples,
  buried treasure and trial chambers are never looked into, where saddles, diamonds and enchanted books come from early.
- Food: `FOODS` holds meat, bread, baked potato and apple. Fish, stews, golden carrots, pumpkin pie, cake and cookies
  are missing, while what they are made of is already farmed. Each is a line of the table, once it can be made.
- Riding: boats are rowed (`sail.ts`), but horses with a saddle, donkeys or llamas that carry, and minecarts are not.
- Dangerous places: the warden is only a threat in `threats.ts`. Ancient cities (walking quietly), ocean monuments
  (water breathing), trial chambers and a raid on a village are not played.
- Pets: a wolf or a cat is never tamed (seen from a search of the code, not confirmed in game).

## Determinism and AI

- Review where everything is fully deterministic and where AI could make things more natural or
  customisable, without bringing abnormal behaviours.
