# Mindcraft companion: architecture and intent

**The goal of the project: the player can treat the bot, as much as possible, as another human player.** What it does,
how it does it and what it says are judged against what a human player beside them would do.

This repository is a fork of Mindcraft. What matters here is `src/companion/`: a Minecraft
companion bot where a **local LLM decides what to do** and a **deterministic engine decides how**.
Read this file before changing anything in `src/companion/`: most wrong turns come from putting a
capability in the wrong layer.
The IMPROVEMENTS.md file lists the things we still need to do for the bot to be fully done. We always aim
to make this list shorter by implementing new behaviors, test them in game, fix all the bugs seen on the way, 
and remove the line in the file. 
Always fix the bugs you see right away.

## The intent in one paragraph

The harness is made of **very robust elementary bricks** that can be combined into anything,
plus **a few predefined, parameterisable patterns** (a pen, a field, a nether portal...) that make
**no opinionated choice about play style**. Everything opinionated (a cow farm, a starter base,
"settle down here") is a **user pattern**: written by the player or by an AI on their behalf, as
plain JSON. So user patterns must be easy for an AI to write and to check. When something the
player asks for does not work, the fix belongs in a brick, a composition, an operator or a
knowledge table, **almost never** in a new high-level pattern or in code that encodes a way of playing.

## Layers, bottom up

Each layer only knows the one below it. A capability lives in the **lowest layer that can hold it**.

| # | Layer | Where | What it is | What it must not do |
|---|-------|-------|------------|---------------------|
| 1 | Hands and rules | `bricks/hands.ts`, `bricks/rules.ts`, `bricks/tools.ts` | The one door every act on the world goes through (`bot.dig`, `bot.placeBlock`...), wrapped once. The rules of caution (do not break someone's chest, do not trample farmland, do not dig under sand, do not dig away the way back up: `wayback.ts`, a small walk round a block that is the floor of a way, with it and without it; cross the deep dark crouched, breaking and putting down nothing a sculk sensor beside a shrieker would hear: `sculk.ts`, the rule `hush`; strike no item frame but those of the End's ships, the rule `displays`; break no spawner but on purpose, the rule `spawners`...) are enforced here, for the bricks, the path-finder and the old Mindcraft skills alike. So is the choice of what to hold for a dig (`tools.ts`): a tool is required (stone) or optional (earth, wood), and one that does not help is never worn. | Plan or retry. A rule reads the world and refuses or follows up, nothing more. |
| 2 | Bricks (24) | `bricks/*.ts` | One gesture each (go to, break, place, use on block, activate, enchant, combine at an anvil, a grindstone or a smithing table, brew at a brewing stand, attack, use on entity, trade, hold, use item, craft, move items (a chest, or a donkey's pack), toss, pick up, wait, look, say, write, row, ride: a horse steered over the ground, a cart pushed along its rails, fly: wings worn, through points in the air and down on a block). Data is their only parameter. They report whether they did their one thing. `light.ts` is the one place where light is read (see the design rule below). | Walk to the target, choose a tool, retry, know what they are for. |
| 3 | Compositions | `compositions/` (barrel `compositions.ts`) | Bricks strung into gestures the engine asks for: mine a vein, hunt, explore, build a list of cells, herd, breed, cross a portal, fish (from the bank, in open water for a treasure: what a rod reels in is `caught` in `knowledge.ts`), and before a long walk: with an elytra and the rockets the way wants (`FLIGHT` in `knowledge.ts`), flown (`glide.ts`: the way through the air planned in legs, `airway.ts`), else a cart along a line of rails going that way, else the bot's own saddled horse near it, over the ground as far as it goes (`ride.ts`, `rail.ts`), then a boat across a lake; in the End, from the main island to the outer ones or back, a gateway first (`gateway.ts`: an ender pearl thrown into its one-block opening, from the ground or from a column built level with it), and out there blocks dug from the island before a long walk, to bridge the void. They walk, pick the tool, retry and know when to stop. | Decide *what* to achieve. |
| 4 | Engine | `engine/` | `model.ts` (State, Condition, Action, Operator, Knowledge, all plain data), `knowledge.ts` (game facts as tables), `operators.ts` (one per kind of action), `planner.ts` (backward search), `perception.ts` (reads only what the goal can need), `engine.ts` (queue + loop: perceive, plan, do the first action, perceive again), `actions.ts`, `verdict.ts`, `spots.ts` (its pure helpers), `dry_run.ts` (a plan without acting, for `validate.ts`). | Contain any LLM call, or item/block/mob names in the planner. |
| 5 | Tasks | `schema.ts`, `validate.ts`, `types.ts` | The vocabulary the LLM and patterns speak: `obtain`, `give`, `store`, `come`, `goto` (a place, or a world: "the nether" becomes `travel` in `validate.ts`, done by the `cross` operator through a portal the bot sees or remembers; both ends of a crossing are noted as landmarks. "The end" goes through the portal of a stronghold: the one whose frames are in the loaded world, one opened before, else the stronghold the seed gives, or without the seed, two eyes of ender thrown apart and their lines crossed (`engine/stronghold.ts`, noted as a landmark), walked to by `delve`; `fill` puts an eye in each empty frame, twelve counted while the frame is unseen; ender pearls come from endermen, a scarce mob, and a hunt does not flee its own prey), `mark`, `tend` (a machine the player built kept running: `engine/machine.ts` reads it as the blocks that are not the world's own (`TERRAIN`) and hold together, and finds where to stand: every chunk of it within the server's simulation distance, a farm of monsters' dark floors more than 24 blocks off and within 128 (`MOB_SPAWNING` in `knowledge.ts`), near what its yield ends up in; the spot becomes the stance `stay` with its `at`, gone back to after every task; at an xp farm, staying is working it as the player said when they marked it (`use` of the `mark`: a button pressed, a wait, what comes down struck by hand or blade; `validate.ts` has the model ask them first), `grind`, with the blade for what comes down whole), `locate` (the nearest slime chunk or structure, from the world's seed when the player turned the seed tools on: `seed.ts`, and `seed_wasm.ts` for the structures, built from `wasm/seedtools` by `scripts/build-seed-wasm.sh`), `take` (a chest the player points at: look inside or take from it, whatever the rules on chests say) and `reserve` (what may be taken out of chests): both only ever from the player's own words, a pattern may not send them, `resume` (a task by the number `[STATE]` gives it: what a player's new request cuts short is put aside, never dropped, and taken back as it stood; player only too), `explore`, `sleep` (`now`: to bed, by day the click only sets the spawn; `never` / `with_players`: whether the bot goes to bed when a player in sight does, kept at once with the queue, not behind it: the night passes only once every player sleeps, so a player in bed takes the bot from its work or its stance, `compositions/bed.ts`: a free bed near, else one carried put down by the sleeper), `breed`, `herd`, `enchant` (an item at an enchanting table, with the enchantments the player wants, the level of offer aimed at and the most levels to spend: the levels first: at an xp farm the player showed (a `mark` of kind `xp_farm`: what comes down it is struck by hand, `compositions/grind.ts`, and is no danger to the engine; its spawner is left alone, lit while the farm round it is built and its torches taken back once it is marked), else mined out of the common ores of the `experience` table of `knowledge.ts`; bookshelves made and put round the table for a level its shelves do not reach, the table put back among those already standing (a bookshelf is no source of books: `KEPT` in `knowledge.ts`); at the table, the offers of that level, then the one showing a wanted enchantment; none showing one, a book carried, enchanted first, turns them over (`rerolls`; none is made for it), else the best; `validate.ts` refuses an enchantment that does not go on the item, and sends one no table gives (mending) to `combine`; a table whose offers ask for more levels says how many, and that many are gathered), `combine` (at an anvil, an item with an enchanted book the bot carries or buys from a librarian in sight (what villagers sell is `sellers` in `knowledge.ts`, bought only beside a seller of that trade; a trade none of them makes is `not_sold`, and the plan takes another way), its own material to repair it, or another of the same item; or at a grindstone, `with` it, an enchanted item carried made bare of all but its curses (the game data's `curse`); what the anvil asks in levels is gathered, the work saved on the task as soon as it is done; for both, the report of a task done says what the item bears, read in the bags after the gesture, so that the model tells nothing it made up), `kill` (creatures for the kill itself, counted in the ledger by `slay`; a mob with a `lair` in `threats.ts`, the ender dragon, makes the plan go there first, and a boss wants an iron sword), `search`, `tame` (a horse, donkey, mule, llama or camel, from `MOUNTS` in `knowledge.ts`: climbed on until it takes to the bot, then saddled, a chest on one that carries when asked; the bot's own from then on, remembered by the game's id of it, ridden on long walks, and its pack loaded when the bags fill and taken from like a chest; or a wolf, cat or parrot, from `PETS`: fed what it eats until it is tame, then stood up to follow, `compositions/pet.ts`, the game telling whose it is; only on the player's word, never by the bot's own choice), `pet` (the bot's own pets of a kind, or all, told to sit or to follow: the one the player looks at when they look at one; a parrot on a shoulder is shaken off by a jump first), `dig`, `build` (shapes from `shapes.ts`; the plan of each build that stands is kept in `bots/<name>/built.json`, the builds of one pattern as one record), `check` (what the bot built looked over against that plan, the build nearest the spot shown: what is not as planned is told, and the task becomes the build of those cells alone), `do` (a pattern). `validate.ts` checks a turn against the game **before** anything is promised. | Grow new task types for one use case. |
| 6 | Patterns | `patterns/` | JSON data: params, structures (boxes or layers in a shared frame, with named marks), steps. A step is a task (exactly as the LLM writes one), a `structure`, a `script` (brick lines + what they ensure) or a `do` (another pattern). `expand.ts` turns a pattern into tasks; `check.ts` says precisely what is wrong. | Carry code. A pattern has no semantics beyond the tasks it expands to. |
| 7 | Brain and companion loop | `brain.ts`, `decider.ts`, `triage.ts`, `companion.ts`, `profiles/defaults/_default.json` (`companion` prompt) | One schema-constrained LLM call per player message and per finished queue. Before a player's message is answered, its kind (talk, order, addition, stop) is asked as a closed question read through the model's first token, among the kinds the state allows; when the model is sure, the turn's schema is narrowed to it. Reports, deaths and debug commands (`!obtain`, `!do`, `!brick`...) come in here. `reference.ts` and `wiki.ts`: a second closed question (does the message need the Minecraft wiki?) is read beside the first; when it does, the model names the page, an excerpt goes into this turn's `[STATE]` only (`embeddings.ts` ranks its sections). | Tell the engine *how*. The LLM picks tasks, never gestures. |
| 8 | Adapter | `adapter.ts` | The only place that touches Mindcraft's JavaScript: typed ports (`WorldView`, `Skills`) over the mineflayer bot. | Hold logic. |

## The client is outside the bot

The bot is everything under `src/`: it runs headless, and nothing in it knows whether a client is watching. The one
client is the desktop app of `mindmine/` (Flutter, its own project: its own `.claude/`, its own checks with
`melos run check`, nothing of it is seen by `npm test`). For an AI, the command line is the other door: `node main.js`,
`scripts/ask.ts`, `scripts/events.ts` (see the `live-test` skill).

- **One contract, owned by the bot.** A client only knows the MindServer (`src/mindcraft/mindserver.js`): its socket
  events and its HTTP routes (`/settings_spec.json`, `/assets/item/...`). `scripts/ask.ts` goes through the same door.
  What a client may send or read is decided there, and described by data the server serves (`settings_spec.json`),
  never by a copy kept in a client.
- **A client is a remote control.** It shows what the server sends and sends the player's commands back. No game
  knowledge, no decision, no validation of a task lives in a client: when one needs a value or a command the server
  does not give, the fix is an event or a route of the MindServer, fed by the layer that owns the fact.
- **The bot never bends to a client.** No file of `src/` imports from, reads or assumes `mindmine/`,
  and no behaviour of the companion depends on a client being connected. A change asked "for the app" that would move
  a layer of the table above is the wrong change.
- **No shared files.** A client does not read or write `bots/`, the profiles or `settings.js`, even when it runs on
  the same machine: what it needs from them goes through the contract. The desktop app starts the bot and the
  model itself, as separate processes, and still talks to them through the MindServer. What a client ships of the bot
  is decided by the bot: `scripts/bundle-bot.sh` copies what it needs to run, and checks that the copy loads.
- **One oldest version of the game.** `src/mindcraft/game_versions.json` names it (26.1, the one the bot is tested on).
  A world older than that is refused when it is asked (`mcserver.js`), and a bundle leaves the data of older versions out.
- **Working on the app:** start the session in `mindmine/`, where its rules, skills and reviewers load; from the
  root they only load once a file of `mindmine/` is read, and the reviewers not at all.

## Design rules

- **Knowledge is data.** A new use of an item on a block is one line in the `uses` table of
  `knowledge.ts` (for example the hoe on dirt, or water from a bucket). A new kind of action is a new
  operator. The planner never names an item.
- **Fix at the layer where the fault is.** Examples from past sessions: a craft that left items
  in the 2x2 grid was fixed in the craft skill, not by retrying higher up. "Earth under a block cannot be
  tilled" is a property (`open`) of the hoe's line in the knowledge table, and so is "tilled earth only
  lasts near water or sown" (`lastsNear`): the planner then puts the water or the seed first by itself.
  An order between actions is a need of an operator, never a reordering of the plan after the fact:
  two such reorderings undid each other and made the bot put a table down and take it back for minutes.
- **Robust to restarts.** The agent process is restarted often (crashes, code reloads). Nothing that
  matters may live only in memory: the queue, the frame a pattern is laid out in, named places, and the
  blocks the bot put down itself are all persisted in `bots/<name>/companion.json`. Save state as soon
  as it is decided, not when the task ends.
- **What grows is not waited for.** The engine never waits for crops or breeding cooldowns. It reports
  `not_ready` / `resting` (TASK WAITING) and the player asks again later.
- **Promise nothing unchecked.** Every task, including every step of a pattern, goes through
  `validate.ts` with a dry run of the plan. A refusal returns to the LLM as a REJECTED line that tells it what to
  say or ask instead.
- **Small local model, generic prompt.** The LLM is a small local model (LM Studio, see `andy.json`).
  The `companion` prompt is the vocabulary, true for every request: never add a rule or an example
  for the request under test. When the model picks the wrong tasks, the layer that refused them says
  what to do instead (a REJECTED message of `validate.ts`, worked out from the knowledge tables). Test
  for a prompt line: would it still help if the player had asked for something else?
- **The bot speaks with one voice.** The engine decides when the player hears of something and what is true; the model says it
  in the persona's words. Between two turns that is `voice.ts`: a prompt of its own with the persona, the last lines exchanged and
  the fact, never the state (in front of the whole turn prompt, the model spoke of its task instead of the fact). A line of the
  engine's own is only what is said when the model fails. A new event the player should hear of brings its fact whole, in the
  second person (`FACTS` in `progress.ts`): the model sees nothing else of the game. The model never translates a name of the
  game: what it is told carries the names the player's game shows (`names.ts`, from the game's language files, kept in
  `bots/_lang`), and it makes up its own otherwise ("un creux" for a creeper). The language is the player's setting `language`
  when set, else the bot's choice (the `language` of a turn, kept in `Memory`), English at first.
- **The wiki is for the model, never the engine.** A page of minecraft.wiki is prose that anyone can edit: it reaches
  one turn's prompt and nothing else. It is not kept in the conversation, the summary or the facts (a turn written with
  a page in front of it remembers nothing), the engine and the validator never read it, and what is sent to the wiki is a
  page title and a few words, never the player's own. What the bot can do stays in the knowledge tables: when a request
  fails for want of a fact, the fix is a table line, not a lookup. The `wiki` setting turns it off; pages are cached a week in `bots/_wiki`.
- **Light is worked out, never read.** The game sends light once, with the chunk, and leaves the rest
  to the client: `block.light` and `block.skyLight` are stale as soon as a block changes, and nothing
  may read them. `bricks/light.ts` is the bot's own light engine and the only reader: from the blocks
  as they are now and the game data (`emitLight`, `filterLight`), it gives `lightOf` (sky and sources
  apart), `lightAround` (the higher of the two) and `skyAround`, and it owns `DARK`, the one threshold
  under which a place wants a torch. The layers above get it through the ports (`WorldView.light`,
  `WorldView.lightAt`); a light source the data does not tell is one line in that file.
- **The nether is not the overworld.** Digging in is no cover there (netherrack burns, a ghast's fireball lights it): `defense.ts`
  answers `withdraw` (leave by a known portal) or runs instead of `shelter`. The rule `elsewhere` (`rules.ts`) refuses a bed
  (it blows up) and water (it boils away). Night is the overworld's alone. A mob the game data files under animals but that
  attacks (hoglin) is in `HOSTILE_ANYWAY` (`threats.ts`). A death in another world is not recovered,
  but in the End: the spawn is set by its portal before the way in, and what was dropped is gone back for through it.
  A fireball is struck back at its shooter by a reflex of the body (`compositions/deflect.ts`, on every physics tick, whatever the
  engine is doing): the server only sends a ball's position every ten ticks, so it is extrapolated from its velocity. A ghast is `deflect` in `threats.ts`: neither fought nor fled while the bot is healthy; hurt, it leaves by a portal. Armor that is
  carried is put on (`armor.ts`, knowledge as a table); in the nether a golden piece goes first and stays on, and then piglins
  (`calmedBy` in `threats.ts`) are no threat. Gold is bartered with them (`compositions/barter.ts`): a handful tossed among a group,
  each piglin taking one, the draw it throws back an average in `knowledge.ts` (pearls, one for about fifteen ingots), only with
  piglins in sight and a piece of gold to wear (`wears` of the entity use). Armor carried is put on while idle too.
- **A fight is a blade, a shield and a bow.** The fight the engine asks for is `compositions/fight.ts`: what is far off is
  shot when a bow and arrows are carried (`archery.ts` works the aim out from the game's rules of flight), what comes close
  is struck with the best blade, the shield up between blows; under half health a golden apple carried is eaten whatever the hunger, and the drops of the dead are left while hurt among monsters. The game never tells a client how hurt a creature is (its health is sent once,
  when it appears): a hit is the hurt the server sends (`hurtSince` in `compositions/shared.ts`), a boss's health its bar
  (`bossHealth`), and what a farm left of a mob the blows it stood up to. The shield is shared (`shield.ts`): the fight, the reflex
  against what flies and the one against a swelling creeper each ask for it by name, and the hands lower it to draw or strike.
  With a bow, a creeper or a witch (`shot` in `threats.ts`) is shot from afar instead of making the bot dig in; with a shield and a
  blade, a creeper (`parried`) is struck, never while it swells: the shield turned to it takes the blast (measured: twice, in diamond,
  no health lost), where a run from it was followed for fifty blocks. Hurt, a fight the bot wins before it is down (`winsDuel` in
  `defense.ts`: the blows it takes while it strikes them all down) is fought rather than run from with the monster at its back; an
  enderman or a breeze is `arrowproof`. What shoots and with what is the `launchers` table of `knowledge.ts`. Something
  that comes within arm's reach during a draw cuts it short for the blade. The loot is picked up where each one fell (and
  under it). A hunt for a monster's drop (a blaze's rod, `scarce.ts`) fights it the same way. What a kill only drops by luck (a wither
  skeleton's skull, `RARE_DROPS` in `knowledge.ts`, with what each level of looting adds) is farmed a kill at a time, struck with
  the blade with the most looting (`lootingBlade`, no arrow for what comes to the blade); `validate.ts` tells the player how
  long it takes and what looting III would save, and has them say whether to enchant for it first. A level the game does not
  have (looting V) is refused, and the player asked whether the best there is will do.
- **A far search heads for the habitat, then spirals.** `scarce.ts` gives each rarity a `habitat` (biome words, or a structure the seed
  knows): the engine's own reading of its `where` sentence, which the wiki cannot be (the engine never reads it). `headForHabitat`
  (engine) goes there first: with the seed, the nearest such biome (of the dimension the bot is in) or structure whatever the distance (`Seed.biome`, `seed.ts`), else
  the structure an explorer map carried shows (`WorldView.charted`: a `filled_map` named by where it leads in `charts.ts`, its mark read off the stack's
  components as a player reads it off the map; bought from a cartographer, `trial_explorer_map` and the others, a line of `knowledge.ts`), else
  a biome of the loaded chunks (`WorldView.biomeNear`). The player is told how far it is (`heading` event) and the search still has to be
  agreed to. Nothing found: the blind spiral, as before. Layers of ores are not habitats: they are `underground` in `knowledge.ts`.
  What lives in a structure is looked for in it: the blocks it is built of (`builtOf`) seen from 128 blocks are walked up to, ground
  looked over skipped, wing after wing (`intoStructureSeen`, `explore.ts`). So are a mansion's evokers found for a totem (its quest:
  the walk to the mansion sent with the search of its rooms, `questHalfSent` in `validate.ts`); in a fight, what calls up others
  (`summoner` in `threats.ts`, the evoker) is struck before anything nearer, and a golden apple carried is eaten between blows when
  low. Measured: in diamond with four golden apples, an evoker killed and its totem taken in under five minutes twice; killed once by
  the vindicators, once by a creeper's blast taken in the back (now met behind the shield, the walk stopped). Back to life far from its things,
  the bot gives up an expedition (`expedition` in `companion.ts`) rather than set off bare. After any death the trip back for
  the things goes at once, and the rest of the work waits (`afterDeath` in `Memory`) for a turn of the model of its own: go on as it
  was, get ready first (its tasks before the work), or stop (the work put aside, for `resume`); the player speaking first, or the turn
  failing, puts the work back as it stood. Where it last died is kept (`lastDeath` in `Memory`): a `goto` to "death" (`meansDeathSpot`
  in `places.ts`) is the walk back there, whose report says what it picked up, or that nothing was left.
- **The dragon is fought by `compositions/dragon.ts`.** The crystals first, shot from their pillar's foot: an arrow lobbed on the high arc
  (`archery.ts`, `crest`) clears the pillar's edge and the bars of a cage, and the flight is simulated block by block before it is let go.
  Then the dragon, aimed low at its body (arrows only hit its parts), with arrows kept for the end; on its perch its head (part `id + 1`)
  is struck with the blade. Its breath is magic, armor does nothing: in the End a reflex of the body (`compositions/breath.ts`) runs out of
  every cloud, from every fireball coming close and sideways out of a charge, whatever the engine is doing. Hurt, the bot stands back to eat. A carved pumpkin
  that is carried is worn in the End (`armor.ts`): endermen leave it alone. One that turned on the bot (it struck it, or screams with its head turned to it: one hurt by the
  dragon screams at the dragon, `anger.ts`) is struck first, down from a column if need be, but never chased to the fountain while the dragon lands there, sits or takes off; the calm ones are never struck, by a sword's sweep either (the rule `sweep`: the blow is then struck from a jump, where a sword does not sweep and lands a critical hit). While a kill is the task
  under way, its creature is no danger to run from, between two of its steps too; in its lair, it and what the fight deals with itself
  (`escort` in `threats.ts`, the endermen) are no business of the engine's defense, hurt or not (`owned` in `defense.ts`), and so is hunger: the fight stands back
  to heal and eats by itself. The head of the perched dragon is struck from beside it, out of the breath before its mouth, and only once it sits:
  landing and taking off, its head and wings strike whoever stands in their way, so the bot waits out of their reach. Mindcraft's reflex against fire punches out the flames at the feet
  without cutting the fight short, and leaves the water bucket alone. What goes into the End for the fight (a bow, 64 arrows,
  meals, blocks, a water bucket, a carved pumpkin, armor no worse than iron) is `provisions` in `threats.ts`, gathered before the trip, unless the player says to go as the
  bot is (`as_is` of a `kill`). A crystal out of reach from the ground is shot from a column of blocks climbed beside it (`pillar.ts`),
  where its blast leaves the bot standing; a cage's bars are broken first. It is climbed when the dragon leaves the time for it (it sits,
  or flies far or away: its strafe phase lasts as long as the bot is in sight, so where it is and heads tells, not its phase), and left
  as soon as it closes in. A column whose fall would leave the bot dying is a risk put to the player (TASK BLOCKED `risky`): climbed only
  once they agree (`risky` of a `kill`, refused by `validate.ts` until the risk was told), asked once the other crystals are shot. A column
  whose foot the dragon flew through is come down all the same when the fall is survivable or the bucket breaks it (`pillar.ts`). Knocked off anywhere, a carried water bucket
  is poured under the feet by a reflex of the body (`compositions/fall.ts`): on a block that keeps it round the feet, a stair or a fence taking it inside itself, under them (then the side of a wall where the feet come down, or the body steered on the way down to a block beside, else a wall of its own blocks put down beside the feet in the same tick as the water, `placeNow` in `hands.ts`, and broken again once the water is taken back). Without a bow, snowballs or eggs are thrown at the crystals
  (`THROWN` in `archery.ts`). On the perch, a bed is set off under the head where its blast leaves the bot standing: `bricks/blast.ts`
  reckons it as the game does, and the rule `elsewhere` lets a bed go off outside the overworld only then. Home is the exit portal.
  The egg is not mined: `toppled` in `knowledge.ts` (the egg onto a torch), done by `compositions/topple.ts`. Its breath is
  bottled while it lives (`bottled` in `knowledge.ts`, the `bottle` operator, `compositions/bottle.ts`): out on the island where it
  strafes, a glass bottle used at the edge of each cloud its fireballs leave, the breath on the fountain under its perched head left
  alone; the reflex of `breath.ts` keeps nearer the clouds meanwhile, the dragon and its endermen the gesture's. No walk steps into a portal
  but the one that crosses it (the rule `portals`).
- **Beyond the dragon, the outer End.** The main island and the outer islands are a void apart (`END_VOID`, `acrossVoid` in `knowledge.ts`):
  a walk across it throws a pearl into a gateway (`compositions/gateway.ts`, before any long walk), so the `move` that crosses it uses up a
  pearl (with an elytra and the rockets `winged` counts in `knowledge.ts`, the void is flown over and the rockets burn instead), and a search for what lives out there (`beyondVoid` of a habitat in `scarce.ts`) carries two and blocks to bridge with (end stone
  among them, `EXTRA_SCAFFOLD` of the walk). The elytra is `framed_elytra` in `scarce.ts`: `bricks.kindsOf` names an item frame by what it
  holds, the frame is hunted like a creature (struck, its drop picked up), seen from far off and climbed to with the blocks dug for it
  first (`hunt.ts`, `frame.ts`); a frame outside the End is a player's (the rule `displays`). A shulker's bullet is struck by the reflex that deflects
  fireballs (`deflect.ts`, a homing ball struck where it is); its lift is ended with milk when the fall it ends in would not be broken,
  else steered back over ground (`levitation.ts`). A shulker is `shelled` (shot and struck while open) and `fixed` (no horde to hide from,
  fought within reach); its shell is a `search` of a city (`shulker` in `scarce.ts`), each shot from a stand found around it, or from a column of its own blocks put up on the island beside it when no floor has it in sight (one on the outside wall of a tower), never climbed to through the tower's walls once a column was tried (`fight.ts`). Without the seed, the search goes through the gateway that faces out and spirals on from the other side.
  High over the void the bot walks as a player does (`compositions/skyway.ts`): a bridge of its own blocks walked crouched, from a column
  to a ship's frame and back, and a stair put down step by step off the top of a gateway, where the way through leaves it.
- **Wings are flown, not walked with.** Before a long walk, an elytra that holds out and the rockets `rocketsFor` counts (more over
  the End's void, more under the nether's roof) make the bot fly (`compositions/glide.ts`): the way through the air is searched in
  cubes of air kept off the rock (`airway.ts`, ideas of nether-pathfinder's), in legs planned again as the world loads; the brick
  `fly` steers by trying looks in the game's physics before taking them (a look ending in rock is traded for one that does not), lights
  a rocket to climb or when the glide slows, climbs out nose up after the jump, and comes down on the block chosen near the goal
  (open ground, no tree crown, water only at sea) under a parachute: the nose held up, the body sinks slowly and turns where it looks.
  A flight nobody steers (interrupted, restarted, rockets out) is landed by a reflex of the body (`watchGlide`); the other reflexes
  that turn the head keep still in the air, and the rule `wings` never takes the wings off there (the chestplate goes back on, landed).
- **No walk falls off a bridge.** In every world, a body about to step over a drop that hurts (more than three blocks, the void, lava)
  crouches by reflex (`guardEdges`, `fall.ts`), unless the path-finder's way goes down there; a stride never cuts across a cell with no floor.
- **What keeps to the water is fought from its edge.** A drowned is `waterbound` in `threats.ts`: by day it goes only after
  whoever is in the water. One holding a trident is a kind of its own (`bricks.kindsOf` names a creature by what it holds:
  `drowned_with_trident`, ranged, its throw in `MENACES`; only it drops the trident, `RARE_DROPS`). Hunted, it is drawn up to
  the shallows where the bot stands, shield up (`compositions/wade.ts`), and swum at behind the shield only when no other
  thrower flanks; hurt or outnumbered, the bot goes up the bank out of their throw, not into a hole nor a swim away, and a task
  among more than it takes on ends `outnumbered`. A search for it walks the shore facing the hops at sea (`explore.ts`).
  Measured: two drowned with tridents killed a bot that dived after them; drawn to the shallows, one was killed and its trident
  picked up with no health lost, and a shield breaks after about forty throws.
- **A raid on the village is fought, by one fit for it.** A raid is read from its boss bar (`bricks.raidOn`); its raiders are `raider` in
  `threats.ts`. Armed, fed and in health, the bot leaves its task for them (`defending` event, said once), armor carried put on first, one
  far off walked to before the fight; what would take it down in fewer than three blows as the armor worn leaves them (`blowOf` in
  `defense.ts`, `hits` and `throughArmor` in `threats.ts`: a vindicator to one in iron) is left to the golem and the player. In a raid it
  stands up to twice what it otherwise takes on before digging in. A ravager `outruns` the bot: dug in from (sand dug by hand, a lid
  never of what falls), run from when no hole can be dug, never fought. A monster within arm's reach is struck, not dug in from. Gone
  off for food with none carried, the bot says so once a trip (`foraging`). Perched where every way off is a longer drop than three
  blocks (a roof, a lamp post: `perched` in `rules.ts`, a tree's crown is none), the careful walk lets it jump down at a cost it can bear.
  Every fight the defense starts is watched (`watchedFight`): it stops as soon as the decision changes. Armor carried is put on before
  the first blow, and a bot hurt among what shoots backs out behind a wall to eat (`mendInCover`, `cover.ts`) rather than running with
  its back to them.
  Ominous trial chambers are fought for a heavy core (`trialed` in `knowledge.ts`, the `trial` operator, `compositions/trial.ts`): an
  ominous bottle drunk unless the omen is on (the bot's, or a spawner already ominous), each spawner around woken and its waves
  fought (they are the trial's, not the defense's: `trialing` in the engine, which eats between waves itself), the bot backing out to
  eat when hurt (striking the one or two that follow it round the wall, then eating again) and leaving them to the defense when it still goes down, and striking what comes up to it on its walk from one to the next; its keys picked up and put in the ominous vaults, a spawner or a vault no corridor leads to (a floor up a ladder shaft, a trench apart) reached through the walls, as a player does; the omen is the bot's own or that spawner's, another bottle drunk once it wears off. A key
  comes about three times in ten, a heavy core about one vault in twelve: the quest says so. Measured: in iron the strays of an
  ominous spawner killed the bot; in diamond it beat them and opened a vault.
  A raid is also called on purpose, for the totem its evoker drops (`raided` in `knowledge.ts`, the `raid` operator): an ominous bottle
  drunk among villagers, then every wave fought to the bar's victory (`compositions/raid.ts`), its raiders that fight's and not the
  defense's; a raid on already wants no bottle. Asked for, the totem is told as its quest first, the raid marked as the step to start
  right here when the plan starts it where the bot stands, and sent on the player's yes.
- **A spawner is dealt with by reflex.** Between two steps, with nothing pressing (`survive`, beside getting armed and
  dressing), a spawner within 16 blocks is lit with carried torches until every cell it spawns in (four blocks round, one up or
  down, two of air over a full block: where its creature stands) has a block light of `SPAWNER_QUIET` (`light.ts`), or broken when `BROKEN_SPAWNERS` (`threats.ts`) names its creature
  (silverfish). What it makes is read from its block entity (`WorldView.spawners`); one that could not be dealt with is left alone.
  A trial spawner is no such thing: it is woken. A search for what only trial spawners make (a breeze, `scarce.ts`) walks up to
  a ready one (`compositions/spawner.ts`, its state and creature read from the block), and ends waiting (`spent`) when every one
  around was beaten and rests. Dug in among more than it takes on that never leave, the bot walks away and the task ends
  `outnumbered`; with no hole to be had there, it fights in health and backs off hurt, counting every blow at its side (`defense.ts`).
- **A potion is named by what it holds.** The game has one item `potion` told apart by a number in its components:
  `potions.ts` names each as its label reads (`water_bottle`, `awkward_potion`, `potion_of_fire_resistance`,
  `splash_potion_of_long_swiftness`), and above the hands only those names exist (`bricks.kindOf` finds the stack). Every
  brewing is a line of its tables (`BREWS`); the `brew` operator strings the steps from a bottle carried, on one blaze powder,
  at a stand made and put down like any station. A potion is drunk by a reflex of the body (`compositions/potion.ts`, `DRUNK_FOR`):
  fire resistance before what burns in the nether, water breathing under water at half the breath.
- **A boss's loot is a quest, told before anything is tried.** What only a boss or a creature of a far structure gives (a shulker's
  shell, an evoker's totem, the wither's star, a trident) is a line of `quests.ts`: the creature, the steps, why it is long and why
  it is dangerous alone. Asked for it, for what is made of it (a shulker box, a beacon), for the boss's kill or for a `locate` of its
  structure, `validate.ts` has the model lay the quest out and ask whether the player comes along; the steps with a task (the dragon,
  the skulls) are offered, and sent only on the player's yes. A block the world never lays down loose (a dry sponge, a heavy core,
  a wither rose) is no source to explore for (`EXCLUDED_SOURCE_BLOCKS` in `game_data.ts`).
- **The wither is built, then fought by `compositions/wither.ts`.** A creature called up out of blocks is a line of `summoned` in
  `knowledge.ts` (its cells in the order they are put down, the waking one last); the `summon` operator answers the `sees` of a kill
  with it, and `compositions/summon.ts` puts the shape down on a clear spot away from the player, warns them first (`summoning`
  event) and stands off its waking blast. A `kill` of it is told as its quest first, the steps already carried left out, and sent on
  the player's yes; a `build` of its blocks is refused for the kill (a small model drew the T by hand, wrong). The fight stands off
  while it swells, shoots it above half health, strikes it below (its armor turns arrows, and it comes down), the shield up against
  its skulls (`watchMissiles`), milk drunk against the withering, and heals where it stands (it flies faster than a run); it owns the
  wither (`ownFight` in `threats.ts`). Measured: alone in iron the bot dies; in diamond with protection IV it kills it. Met by
  chance, a wither is walked away from, never dug in from. Its roses are what the creatures it kills leave (`killedBy` in
  `knowledge.ts`, the `loose` operator, `compositions/loose.ts`): woken among the animals of the field, it is fought where they stand
  (it goes for the bot first, and follows it away from them otherwise), the deaths about it noted, and the flowers and items they
  leave gathered once it is dead; from its waking on it is the task's fight, and a rose lying about is not picked up on its own while
  it is in sight. Measured: in diamond with protection IV and four buckets of milk, among eleven cows, the wither dead and three roses
  in two minutes.
- **Caution is a rule, not a plan.** Planners should not ask for what a rule refuses. When they do, the
  refusal comes back as a failure naming the rule, never as a silent retry.

## Patterns: built-in versus user

- **Built-in library** (`src/companion/patterns/library/`): only neutral, parameterisable primitives
  that many play styles share: a fenced pen of a given size with a gate, a field of a given crop and size,
  a nether portal frame, and so on. Parameters cover size and material choices; no gameplay decision
  (which animal, how many, what to do afterwards) is baked in.
- **Default patterns** (`src/companion/patterns/defaults/`): the way a player usually goes about something, shipped with
  the bot but the player's own: what to take along before a trip (`prepare_nether`, `prepare_end`, `prepare_long_trip`,
  `prepare_caving`, `prepare_underwater`, `prepare_raid`; which opinion goes where: `.claude/rules/opinions.md`). A pattern of the player's with the same name replaces one (a broken
  one leaves it in place): folders are read library, defaults, `bots/_patterns/` (the player's, shared by every bot), then
  `bots/<name>/patterns/` (that bot's alone) (`patternFolders`). Nothing calls a
  `prepare_*` but the model or the player; what a composition cannot work without stays in the engine (`provisions` in
  `threats.ts`). A step marked `"optional": true` is left out when it cannot be done from here (a potion before blaze powder),
  and the player is told; a step written wrong is still refused. A step with `"if_carried": "<item>"` is kept only when the bot
  carries that item (worn included) as the pattern is asked for, and left out without a word otherwise (rockets for one who has an elytra).
- **User patterns**: anything opinionated. They are written in JSON against the schema
  (`node scripts/check-pattern.ts --schema` prints it, ready to constrain a model that writes one)
  and checked with `node scripts/check-pattern.ts file.json`, which lists every problem with its JSON path. **You do not have the right to create user patterns yourself** unless the user explicitely asks himself.
  A schematic (`.schem` of WorldEdit, `.litematic`) is made into one by `node scripts/import-schematic.ts`, or a client's
  `import-schematic` event (`src/mindcraft/patterns_door.ts`, with `list-patterns` saying whose each pattern is and what is wrong with it, and `read-pattern`, `check-pattern`, `save-pattern` and `pattern-schema` for the app's editor): boxes with the
  `state` of each block (directions written as if forward were north, turned with the frame), whole layers bottom up in parts
  of one build each, each wood and colour a parameter (`"{wood}_stairs"`), what nobody puts down by hand left out and said
  (`patterns/import.ts`, the reader in `patterns/schematic.ts`). A box with `"only": "open"` puts its block only where the cell is open (air, water): the walls of something dug, shut where a cave opens into it, the rock in place left. What is built round something already there (a farm round a spawner) gives an `anchor`: the cell of its coordinates put on the spot it is asked at, where the rest are centred one block ahead. What stands on a wall (`wall_torch`) is put down with its item
  (`wallBlocks` in `knowledge.ts`).
- **Do not add an opinionated pattern to the built-in library to make a request work.** A cow farm, for
  instance, is a user pattern: a pen, a field and `herd` / `breed` steps. If it cannot be expressed or does
  not work, a primitive or a lower layer is missing.
- **Current state:** the library holds `pen`, `field`, `nether_portal`, `fell_and_replant`
  (fell trees and sow each one back: how many, nothing else) and `giant_tree` (four saplings in a
  square, of a wood from a list). A parameter is a number
  in a range, or a name from a list (`choices`), written `"=param"` where a block goes. One with no
  `default` has to be given: `validate.ts` has the player asked for it. Ask before reshaping the library.

## Working on it

- `npm run check` (tsc), `npm test` (node test runner over `src/**/*.test.ts`). Tests run against
  `fake_game.ts`, a world reduced to what the engine observes. Default to quick iterations: run the
  tests touched by a change; the full suite when asked for a complete validation.
- **Live game:** only run the bot in game when the user says the game is open, and follow the
  `live-test` skill (clean slate before every try, `scripts/ask.ts`, debug commands, reload).
- **Models:** the bot is tested with `andy-4.2`; `MODELS.md` compares the models a player may choose
  and is refreshed with the `bench-models` skill.
- **Monitor** (`monitor/`): every report, brick, walk, refusal, watchdog warning and error goes to
  `bots/<name>/events.jsonl` and live to the MindServer; `node scripts/events.ts --summary` reads it.
  A new failure mode worth spotting belongs in the watchdog, not in a `console.log`. A process held up past five seconds is caught where it stands (`monitor/stall.ts`: a thread of its own pauses it through the inspector), a `stall` record with its frames.
- Bot memory: `bots/<name>/memory.json` is Mindcraft's LLM-written conversation summary, reloaded on every
  agent restart. `bots/<name>/companion.json` holds facts, places, the task journal (the last outcomes
  are shown to the LLM), the queue and the blocks the bot owns. `bots/<name>/seen.json` is what it has seen of the world
  (`compositions/sightings.ts`, Baritone's cache): the blocks worth coming back to (an anvil, a spawner, a bed), noted as
  their chunks load and walked back to by an exploration for them; the chunks a search went over in vain, skipped by the
  next search for the same; where each kind of block was last used. `bots/<name>/built.json` is the plan of what it built, for `check`. Delete the four, with the bot stopped, for a clean slate.
  `bots/<name>/agent.json` is the settings of an agent a client made: it comes back, stopped, at each start of the
  MindServer (`saved_agents.ts`). The clean slate keeps it; `destroy-agent` deletes it.
- `node_modules/mineflayer` carries local fixes (window resync between crafts, the bot's own breath only, the sprint action the server understands, getting off a vehicle, the sneak key sent with a click on a creature, the wings opened by the name of the action (`start_fall_flying`: the number it sent got the bot dropped by the server), the slots of a horse's pack, an ominous bottle and a chorus fruit eaten whatever the hunger, a wide turn of the head made over a few ticks: `lookNow` for a reflex, the effects of the player cleared on respawn: a levitation kept past a death lifted the bot for ever, the server's simulation distance kept in `bot.game`),
  kept in `patches/mineflayer+4.39.0.patch`; `prismarine-block` and `prismarine-biome` read the biomes the server sends
  (without it every block's biome has no name, and nothing that goes by biome works); `prismarine-item` reads the enchantments of 26.1 as a list (`enchants`: an enchanted tool threw in the path-finder and in a dig); `prismarine-windows` knows the smithing table of 1.20 and after (a template slot first: the bags start one slot later, or every move from that window lands in the wrong slot); `prismarine-physics` carries the fast swim (sprint in water, pitch-driven
  dive and climb) and the game's margin of 1e-7 in a collision (a body against a wall at a position the server sent
  counted the wall as entered, and the server put it back on every jump) in `patches/prismarine-physics+1.11.1.patch`;
  `mineflayer-pathfinder` the next stretch of a long way searched on the way, the way found before favoured and a fall
  as dear as the time it takes (ideas of Baritone's), and a ladder gone into and climbed facing its wall, never jumped onto
  as a step (an End city's tower is its ladder, then a spiral of slabs). After changing a file there, run `npx patch-package mineflayer`
  at once, or the change is lost at the next `npm install`.
- **Eyes** (`allow_vision`, `src/agent/vision/`): kept apart from everything above. A player's `!look [grounded]` is caught by `agent.ts`
  before the companion loop and handled by `vision/look.ts`, loaded only then: the companion, the engine and the prompt know nothing of
  it. `Camera` draws the bot's view off screen with prismarine-viewer, `Vision` asks the chat model (or `vision_model` of the profile)
  what is in it. It needs the native module `gl`, which does not build on Node 26 (its ANGLE is pre-C++20): run the agent on Node 22.
  prismarine-viewer stops at 1.21.4: `patches/prismarine-viewer` lists 26.1, and the textures of a version are made by another process
  the first time the bot looks (`scripts/viewer-assets.mjs`). The eyes are **not wired to the LLM's turns** (chests and beds are not drawn,
  the facts make a list sound like sight): `VISION.md` says what was measured and what would reopen it.
- Style: comments in English prose that say *why*, in the voice of the existing code. Commit messages
  on one line, conventional commits.
- **Branch:** the work is done and committed on `main` by default; a branch only when the user asks for one.
