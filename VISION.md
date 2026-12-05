# The companion's eyes: what they give, what they cost

The bot can take a picture of what it faces and have a vision model describe it (`allow_vision`, the
`!look` debug command, `src/agent/vision/`). This page says what was measured and why the eyes are
**not wired to the LLM's turns**: they are an inspection tool, for now.

## What exists

| Piece | What it does |
|---|---|
| `camera.js` | Draws the bot's view off screen (prismarine-viewer, three.js, the native modules `gl` and `canvas`) and saves a JPEG. |
| `vision.ts` | Takes the picture, asks the chat model (or `vision_model` of the profile) what is in it. `andy-4.2` reads images. |
| `view.ts` | Casts a grid of rays across the field of view and lists the blocks and creatures the game says are there (the "facts"). Tested in `view.test.ts`. |
| `assets.ts`, `scripts/viewer-assets.mjs` | Make the textures of a Minecraft version the library does not ship, in another process, the first time the bot looks. |
| `look.ts` | The `!look [grounded]` command: the picture alone, or the picture with the facts. No LLM turn. |
| `scripts/bench-vision.ts` | Builds scenes of known content on a platform and checks each description. |
| `scripts/bench-needs.ts` | Measures whether the closed question of `reference.ts` can tell when a message needs the camera. |

**How far it reaches.** `agent.ts` catches `!look` before the companion loop (only with `allow_vision` on) and loads `look.ts` then.
Nothing in `companion/` knows about it, and without a `!look` neither `gl`, `canvas` nor the camera is ever loaded. Outside this folder
it leaves: `prompter.js` (`promptVision`, the vision model made on first use), `agent.ts` (about twenty lines), `patches/prismarine-viewer`
(which also lets `render_bot_view` draw 26.1) and the scripts. To drop it: delete the folder, the two scripts for the bench, the
`!look` branch of `agent.ts`, `promptVision`, and the 26.1 lines of the patch.

## Measures

Measured on 28 November 2026 on `andy-4.2` in LM Studio, Apple M5 Pro, Minecraft 26.1. One run of
`bench-vision.ts`: 15 scenes, two looks each per mode, 60 looks. The scenes and the words that score
them were written by the same person, in one go: read the figures as a first measure, not as a
benchmark.

| | Picture alone | Picture and facts |
|---|---|---|
| Descriptions right (scenes the bench scored fairly, 26 looks) | 14 | 25 |
| Mean time to draw | 32 ms | 29 ms |
| Longest the process stood still while drawing (a timer ticking during the draw) | 73 ms | 43 ms |
| Mean time of the model's answer | 2.4 s | 2.9 s |

The stall was measured with a timer that no longer ships, and so was the "facts with no picture" control below
(a plain call, the report of `view.ts` and no image): both are a few lines to put back if the question is reopened.

The first look of a process also starts the camera: about 1 s. A whole `!look` takes 2.3 to 4 s.

Two scenes were left out of the figures because the bench was at fault: a pool left by the previous
scene was in the picture of "nothing there" (so "water" was true), and the keyword for the hut asked
for the word "house" of a description that rightly said "a cobblestone wall with a wooden door".

What the picture alone got wrong, scene by scene:

| Scene | What the bot said | Whose fault |
|---|---|---|
| Crafting table | "a single chest" (twice, sure of itself) | The model: the table is drawn plainly |
| Furnace | "a stone block with a dark interior" | The model |
| Iron ore | "brown patches on a dark gray wall" | The model |
| Chest, bed | nothing: "no structures visible" | **The renderer**: they are not drawn at all |
| Villager | not named (a pool left from the earlier scene was) | Unchecked: the picture was not looked at |
| Diamond ore, wool, tree, wheat, lava, water, pig, cow | right | |

Materials are named loosely: the same stone floor is "gray concrete", "cobblestone" or "gravel" from one
look to the next.

## What it is good for

- **It sees how things look**, which no table of the game says: colours, a lava pool, a wall with a door
  and a window, a tree, a field. The scenes it got right are those where the look is the answer.
- **It is cheap in time where it matters**: drawing takes tens of milliseconds and does not hold up the process
  (the watchdog's `blocked` starts at several seconds; the longest stall seen was 73 ms).
- **It stays local**: the picture goes to the same server as everything else; `andy-4.2` reads it.
- **A person can see what the bot sees.** The pictures are kept in `bots/<name>/screenshots/`. For debugging
  ("why does it not see the chest") this is worth having whatever the LLM does.
- **The decider can route to it.** On 59 messages (`bench-needs.ts`), with the camera as a third option beside
  `none` and `wiki` and a precise wording, the messages that need it get 0.36 to 0.8 and those that do not stay
  under 0.27, "regarde dans le coffre" and "tu vois quoi autour de toi ?" included. The triage reads 15 of 16 such
  messages as talk, so no task is forced.
- **`view.ts` stands alone**: what is in view, by name and distance, from rays, without a picture.

## What it costs, and why it is not wired

1. **The renderer has blind spots, and they are the objects a player asks about.** Chests and beds are not
   drawn (they are drawn by the game client as entities, not as blocks). Signs, banners, shulker boxes, heads and
   ender chests are very likely the same; they were not tried. The model cannot describe what is not in the picture.
2. **The facts hide that.** With the facts in the prompt, "chest" and "bed" are named and the score rises from 14
   to 25 of 26, but the picture shows nothing: the model reads the list and writes "in the distance, I spot a chest"
   or "a small cluster of red beds". It sounds like sight and it is the engine's list in other words, with details
   made up. The answer to "does the picture add anything over the facts?" is not measured: the control (the facts
   with no picture) was run once, on a plain view, and the model wrote "bedrock and deep caves".
3. **It is confident when it is wrong.** A crafting table called a chest, twice, in a sentence that says nothing
   of doubt. A wrong "I see" costs more in a game than no "I see".
4. **What it adds, the engine knows.** `In sight`, `WorldView` and `blockAtCursor` already say what is around, by
   name. The picture adds appearance, and only appearance: it makes the bot no more able to do anything.
5. **It does not look where it is told.** `idle_staring` (on by default) turns the head to the nearest creature or
   a random direction every few seconds; the first pictures of the bench were of the wrong side. A look that means
   something must aim first (the `look` brick), which is a task of its own.
6. **It needs a Node the rest of the project does not use.** `gl` does not build on Node 26 (its ANGLE is
   older than C++20): the agent has to run on Node 22. prismarine-viewer stops at Minecraft 1.21.4: 26.1 works
   through `patches/prismarine-viewer` and `scripts/viewer-assets.mjs` (a 13 MB table of block states, made by another
   process the first time the bot looks), and every new Minecraft version will need the same.
7. **Not measured**: whether the vision call evicts the cached 4k-token template of the turn (a cold turn costs
   about 3.8 s more), what the camera costs while idle (it keeps listening to chunks once started), and a
   description with a vision model other than the chat model.

## Decision

The eyes are **not wired to the LLM**. `!look` stays, as a way to see what the bot sees; `allow_vision`
(off by default) turns it on.

What would reopen it, in this order:

1. The renderer draws the block entities (chest, bed, sign, banner), or the facts say plainly that a thing is not
   in the picture. Without that, the model describes a list and calls it sight.
2. A control that shows what the picture adds over the facts: the same scenes, facts only, scored the same way, with
   scenes written by someone else.
3. The cache of the turn survives a vision call (or `vision_model` is a second model).
4. The agent runs on the project's Node, or the Node 22 requirement is written into `engines` and the launch.

If it is wired then, the shape is the one `reference.ts` gives the wiki: a third need read in the same closed
question as the other (`camera`, with the wording of `bench-needs.ts`; the threshold of the wiki moves from 0.1 to
about 0.5 at the same time), a short vision call before the turn, its text in this turn's `[STATE]` only, never in
the conversation, the summary or the facts, and never read by the engine or the validator.
