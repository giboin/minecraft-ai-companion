---
name: bench-models
description: Measure the local models the companion supports against each other and refresh MODELS.md, the page that tells a player which one to pick. Use when the user asks to bench or compare the models again, to try a new model, after a change to the companion prompt, the turn schema or the reading of messages (triage), or before a release.
---

# Benching the models of the companion

`MODELS.md` (repo root) is product documentation: a player reads it to choose a model for their
machine. Its table is written by a script; the sentences around it are yours to keep true.

## Before the run

- LM Studio's server is running and every model of the list is downloaded (`lms ls`). A model
  that is missing is the user's to download: say which file, from the table "Getting the models".
- The bot is stopped (`pkill -f "node main.js"`): it shares the inference server.
- The machine stays awake and does nothing else heavy for the 15 to 20 minutes of the run. Ask
  the user before starting; a run they did not expect gets a lid closed on it.

## The run

```sh
node scripts/bench-models.ts                         # the three models of MODELS.md
node scripts/bench-models.ts --models andy-4.2,<id>  # others, by their LM Studio identifier
```

Each model is loaded alone, then played through `scripts/bench-turns.ts` (38 whole requests) and
`scripts/bench-decide.ts` (68 messages, what kind each is), both the way the companion runs:
the message read first, the turn held to the reading. The table goes into `MODELS.md` between
`<!-- bench:start -->` and `<!-- bench:end -->`; every answer of every model is kept in
`results/models/` (not committed).

## Before believing the numbers

- **Sleep.** The script throws away and redoes a model during which the clock jumped. Check all
  the same: `pmset -g log | grep -E " (Sleep|Wake)  " | tail` against the time of the run, and an
  answer of more than twenty seconds in `results/models/*.json` (`ms`) means the run is to redo.
  Numbers from a doubtful run are deleted, never averaged in.
- **One pass is noisy.** Two requests out of 38 are five points. Before writing that a model
  passed another, run both a second time and see whether the order holds.
- **Read the failures**, not only the rates: `node scripts/bench-turns.ts --model <id> --triage
  --conditions with` prints each answer that was wrong. A request every model fails is a fault of
  the bench or of the prompt, not a difference between models.

## After the run

- Bring the rest of `MODELS.md` in line with the new table: "Pick it when", the caveats, and
  "Getting the models" when a model came or went. A model that is dropped moves to "Models tried
  and left out" with one line saying why.
- The list the script runs by default (`--models` in `scripts/bench-models.ts`) is the list of
  `MODELS.md`: change both together.
- Never change the companion prompt, the meanings of `triage.ts` or a case of the bench to make
  one model score better: the bench then measures the tuning. A case that is wrong is fixed for
  what it asks, and every model is run again.
