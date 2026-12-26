---
paths:
  - src/companion/memory.ts
  - src/companion/places.ts
  - src/companion/brain.ts
  - src/companion/companion.ts
  - src/agent/history.js
  - src/agent/agent.ts
  - profiles/defaults/_default.json
---

# The bot's memory

## What is remembered, and where

| Store | Written by | Holds | Read back |
|---|---|---|---|
| `bots/<name>/memory.json` | `History` (`src/agent/history.js`, Mindcraft's) | The conversation window (`turns`, about `max_messages`) and a rolling free-text summary (`memory`, at most 500 characters) | Only when the process restarts after a crash (`load_memory`); a normal launch starts with an empty conversation |
| `bots/<name>/companion.json` | `Memory` (`src/companion/memory.ts`) | `facts` per player, `landmarks` (see Places below) and the sites already `offered` to be named, `journal` (task outcomes), `room` (the last one dug, which `"at": "room"` and filling refer to), `executor` (queue and stance), `own` (blocks the bot put down), `mounts` (the creatures it tamed, by the game's id of each, and what it put in their packs), `containers` (every chest, barrel or ender chest it opened or put down, with what it held then, see `chests.ts`), `ender` (what its ender chest holds, the same in all of them), `rules` (what the player said it may or may not take out of chests), and what the loop was in the middle of: `deaths` (when the bot last died, for the two-deaths breaker), `afterDeath` (the work held after a death until the model's turn decides about it), `lastDeath` (where and when it last died, for a `goto` back there), `searches` (the far searches offered to the player, and whether each was agreed to), `unreported` (tasks finished that the model has not been told of yet), `aside` (tasks a player's new request cut short, as they stood, for `resume`), `tasks` (the last number given to a task) and `language` (the one the bot chose to speak, when the player set none) | Always; a normal launch empties the queue (a `stay` at a post, a machine kept running, is kept), the tasks put aside, the offered searches and the reports owed, and keeps the deaths, which count by the clock (`Companion.start(false)`, `Memory.startAfresh`) |
| `bots/<name>/built.json` | `Memory` (`saveBuilt`) | The plan of what the bot built, cell by cell (a pattern's builds as one record), the last 20 | By `check`, and by the validator to find which build the player means |
| `bots/<name>/histories/*.json` | `History` | Turns that left the window, as an archive | Never |
| `bots/<name>/events.jsonl` | `Monitor` | The black box: bricks, reports, errors | Never by the bot: diagnosis only |

Two families, two owners: the **conversation** (what was said, kept by Mindcraft's `History`) and the
**companion memory** (what is known and decided, kept by `Memory`). The engine reaches `Memory` only
through ports (`Places`, `Rooms`, `persist`); the caution rules reach `own` through the `OwnStore`
handed to `keepOwnBlocks`.

## Places

A place is not a name on a coordinate, it is what a player would remember (`src/companion/places.ts`):

- **Landmarks** are kept: a spot the player named (`mark`), the spots a pattern names (`pen.center`,
  `inside`), and what the bot built that means something (a bed, a chest, a field, a portal, a
  shelter). Each keeps its dimension and its biome, which tell two places apart.
- **Sites** are worked out, never stored: landmarks close to one another make one site, whose kind
  (base, farm, portal, camp...) comes from what it holds. A name the player gives inside a site
  names the whole site. Its key (`base@bed_1`) hangs on its oldest landmark, so a queued task that
  names it survives the site growing or changing kind.
- **The model sees** one line per site far away, and the spots of the site the bot stands in.
- **A name is resolved** by `findPlace`, called by the validator: exact name or key, then a word for a
  kind of place ("home", "la maison" for the one base), then a shared word with a given name. Several
  places, none, or another dimension come back as a REJECTED line telling the model what to ask or
  offer instead of guessing.
- What a block or a group means, and the words for each kind, are the three tables at the top of
  `places.ts`: a new kind of landmark, of site or a new word is a line there, never a branch.

## How it reaches the model

`Brain.system()` lays the prompt out **stable first, volatile last**, so that the inference server
reuses its cache for the unchanged prefix: persona, facts about the speaker, place names, patterns,
summary; then the conversation turns; then one `[STATE]` line (vitals, inventory, queue, stance,
earlier outcomes no longer in the window).

The model writes memory through three doors only: the `remember` field of a turn (facts), the fact
consolidation (`Brain.consolidate`, past `MAX_FACTS`), and the conversation summary (the profile's
`saving_memory` prompt). Everything else is written by code from what actually happened.

## Constraints to keep

- **Saved when decided.** Every change is written at once (`companion.json` by write-then-rename,
  `memory.json` on every `add`). The process dies often; nothing that matters waits for a clean exit.
- **No model call on the answer's path.** Summaries and consolidations run in the background, one at
  a time, so that a player never waits for them and two of them never start from the same old text.
- **The engine and the validator never read model-written text.** They decide from structured data
  written by code. The summary and the facts are for the model only.
- **Everything is bounded**, with a stated eviction (oldest out, consolidation, cap), and a model-written
  store keeps a fallback when the call fails.
- **Each thing reaches the prompt once**, and only what can serve the current turn.
- **Old files keep loading.** `Memory` merges the stored JSON over `empty()`: a new field needs a
  default there and must tolerate being absent; reshaping a field needs a migration in the constructor.
- **Restart meaning.** A crash restart resumes everything; a normal launch keeps what is known about the
  world and the players and drops the queue, what was offered or owed about it, and the conversation. A clean slate for a test is deleting
  both files with the bot stopped.
- **One file, rewritten whole.** `companion.json` is rewritten on every change, so its cost grows with
  its biggest list. A store that changes often or grows without end belongs in a file of its own.

## Growing it

- **Choose the family by who acts on it.** When the engine or the validator could act on a piece of
  knowledge (a place, something built, a chest's content, a resource seen, a danger), it is structured
  data written by code from task outcomes or perception, behind a typed port, and the model sees only a
  short filtered view. Knowledge about people (names, preferences, standing requests) is facts. What
  happened lately is the journal and the conversation. Never leave world knowledge only in the summary.
- **State that changes behaviour after a restart lives in `Memory`**, not in a field of `Companion`.
  A field that only survives until the next crash is a bug waiting for a restart.
- **A position is scoped** by dimension (and by world, once there is more than one).
- **Adding a store**: a section in `Memory`, a port in `types.ts` that the engine depends on (so tests
  use a fake), a default in `empty()`, a cap, and a decision about what reaches the prompt (stable part
  if it rarely changes, `[STATE]` otherwise) and how it is filtered (nearest, relevant to the task).
- **Prompt text stays lean**: the model is small. A new memory earns a placeholder only when the model
  must reason with it; otherwise the engine uses it and the model never sees it.

Example: remembering when a field was sown belongs in a structured record written by the build task
and read by the engine to report how long is left, not in a fact the model was asked to remember.
