---
paths:
  - src/companion/memory.ts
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
| `bots/<name>/companion.json` | `Memory` (`src/companion/memory.ts`) | `facts` per player, `places`, `journal` (task outcomes), `rooms`, `executor` (queue and stance), `own` (blocks the bot put down) | Always; a normal launch only empties the queue (`Companion.start(false)`) |
| `bots/<name>/histories/*.json` | `History` | Turns that left the window, as an archive | Never |
| `bots/<name>/events.jsonl` | `Monitor` | The black box: bricks, reports, errors | Never by the bot: diagnosis only |

Two families, two owners: the **conversation** (what was said, kept by Mindcraft's `History`) and the
**companion memory** (what is known and decided, kept by `Memory`). The engine reaches `Memory` only
through ports (`Places`, `Rooms`, `persist`); the caution rules reach `own` through the `OwnStore`
handed to `keepOwnBlocks`.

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
  world and the players and drops the queue and the conversation. A clean slate for a test is deleting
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
