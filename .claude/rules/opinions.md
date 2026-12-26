---
paths:
  - src/companion/patterns/**
  - src/companion/threats.ts
  - src/companion/defense.ts
  - src/companion/engine/engine.ts
  - src/companion/engine/knowledge.ts
  - src/companion/armor.ts
  - profiles/defaults/_default.json
---

# Who decides what: opinions and where they live

An opinion is a choice a player could make otherwise: what to take along, how many, at what tier, which order, what to build.
Every opinion has exactly one home, and it is never the engine's code.

| Home | What it holds | Who calls it | The test |
|---|---|---|---|
| Engine and compositions (`engine/`, `compositions/`, `defense.ts`) | How a gesture is done, and what it **cannot work without**: a fight wants a weapon (`raidCall` sends no bot bare-handed to a raid), a bow shot wants arrows | Itself | Without it, the gesture fails or kills the bot, whatever the player prefers |
| Knowledge tables (`knowledge.ts`, `threats.ts`, `armor.ts`) | Facts of the game: what a mob hits for (`hits`), what outruns the bot (`outruns`), what a piece of armor is worth, what an item is used for | The engine | True in every world, for every player: the game data or a measure says so |
| `provisions` of a lair in `threats.ts` | What the dragon fight cannot be won without, gathered before the trip unless the player says `as_is` | The engine, for a `kill` of that creature | The composition has no other way (no bow: no crystal shot) |
| Reflexes (`compositions/fall.ts`, `compositions/potion.ts`, `compositions/breath.ts`, `armor.ts`...) | The **use** of what is carried: a water bucket poured in a fall, a potion drunk, armor put on, food eaten | The body, whatever the engine does | A player would do it without thinking, with what is in the bags |
| Built-in library (`patterns/library/`) | Neutral shapes and gestures with parameters: a pen, a field, a portal frame | The model, the player, other patterns | No choice of play style is baked in: which animal, how many, what next are parameters or left out |
| Default patterns (`patterns/defaults/`, `prepare_*`) | The way a player **usually** goes about something: what to take before a trip (the nether, the End, caves, the sea, a raid), how many meals, armor from iron up | Only the model or the player (`do`) | It is a habit, not a need: another player would pack otherwise. The player overrides it with a pattern of the same name in `bots/_patterns/` (every bot) or `bots/<name>/patterns/` (one bot) |
| User patterns (`bots/_patterns/`, `bots/<name>/patterns/`) | Anything the player wants: a cow farm, a starter base, their own kit | Only the model or the player | Written by the player, or by an AI only when the player asks for it |

## Consequences

- **What to bring is a default pattern, what it is used for is the engine.** A new danger the bot handles (a raid, a monument,
  the deep dark) gets its reflexes and decisions in the engine, and if a player would pack for it, a `prepare_*` default. The engine
  never gathers for a danger on its own initiative, outside a lair's `provisions`: the player is asked, or asks.
- **A default carries only what the bot uses.** Each item of a `prepare_*` is either used by a reflex or a composition (the water
  bucket by `fall.ts`, the pumpkin worn in the End, the fire resistance potion by `potion.ts`) or is a meal or a block. An item no
  code uses is a promise to the player the bot does not keep: make it used first, or leave it out.
- **What may not be had from here is `optional`.** A potion before blaze powder, a shield before iron: optional steps are left out
  and the player is told; the required ones are what the danger asks for at the least (a sword for a raid).
- **A default stays consistent with the engine's thresholds.** If the engine leaves a vindicator to one in iron armor (`blowOf`), the
  raid kit asks for iron or better, not for diamond: the kit is a habit, the threshold a fact, and neither copies the other.
- **No default for the engine's own needs.** What a composition cannot do without belongs in `provisions` or in a refusal of
  `validate.ts` that says what is missing, never in a `prepare_*` that the player might not call.

## Prepared dangers

| Danger | Engine (decisions, reflexes) | Default to prepare for it |
|---|---|---|
| The nether | `withdraw`, `elsewhere`, piglins calmed by gold, fireballs struck back | `prepare_nether` |
| The End and the dragon, its cities | `dragon.ts`, `breath.ts`, its breath bottled at a cloud's edge (`bottle.ts`), `fall.ts`, `provisions` of its lair; milk drunk against a shulker's lift (`levitation.ts`) | `prepare_end` (the player's kit; `provisions` stays the floor) |
| Caves and the deep dark | `hush` (crouched, silent among sculk), a warden walked away from | `prepare_caving` |
| The sea, an ocean monument | guardians swum away from beyond their beam, water breathing drunk at half breath; drowned drawn to the shallows, met behind the shield, left up the bank out of their throw (`compositions/wade.ts`) | `prepare_underwater` |
| A raid on a village | `raidCall`, `defendVillage`, a ravager dug in from; one called for a totem: `compositions/raid.ts` | `prepare_raid` |
| A woodland mansion | its evokers struck first (`summoner`), a golden apple carried eaten between blows, a swelling creeper met behind the shield | `prepare_raid` (the same illagers) |
| Ominous trial chambers | `compositions/trial.ts`: what the spawners send is the trial's fight, a meal between waves, backed out of behind a wall to eat (`mendInCover`) | `prepare_trial` |
| A long trip | wings and rockets (`glide.ts`), carts, horses, boats, a bed | `prepare_long_trip` |

A new danger handled by the engine adds its line here, and its `prepare_*` when a player would pack for it.
