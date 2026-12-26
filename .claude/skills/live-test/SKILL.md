---
name: live-test
description: Test and monitor the Mindcraft companion bot in a real Minecraft game. Use when the user says the game is open, asks to try something in game, to watch or debug what the bot does live, or to read what went wrong in a past run (bots/<name>/events.jsonl, warnings, errors, crashes).
---

# Testing the companion in a live game

Only when the user says the game is open: a LAN world (`auth: "offline"`), cheats allowed so that
`!say /command` works.

## First: is another session testing?

Before anything else, every time: `ps aux | grep "[i]nit_agent"`. A bot running that **you** did not start
(often from a worktree: `.../wt-*/src/process/init_agent.js`) is another session's test. Then the commands of
the clean slate below are not yours to run: they stop the MindServer on 8080 and delete `bots/andy/`, which
may be that session's. Test in a lane of your own instead (see "Two sessions in one game: lanes"), and
leave its bot, its port and its files alone. With no other bot running, follow the sections in order.

## The port of the world is found, never assumed

A world opened to LAN takes a new port each time, so the `port` of `settings.js` is most often stale.
Do not edit `settings.js` for it and do not rely on its value: find the port first, then give it on
the command line of every process that joins the game.

```sh
lsof -iTCP -sTCP:LISTEN -n -P | grep -i java      # the game's listening port, e.g. *:51554
MINECRAFT_PORT=51554 node main.js                 # the agent joins that port, settings.js untouched
node scripts/scout.ts --port 51554 bot            # the scout too: it reads settings.js otherwise
```

Several `java` lines (a dedicated server, a second game): ping each one before choosing, with
`node -e "import('./src/mindcraft/mcserver.js').then(m => m.serverInfo('127.0.0.1', PORT)).then(console.log)"`,
which prints the world's name and version. No `java` line: the world is not open to LAN, ask the user.

## Every try starts from a clean slate

Before **each** try, not only the first one: the bot stopped, delete `bots/<name>/memory.json`
`bots/<name>/companion.json`, `bots/<name>/seen.json` and `bots/<name>/built.json` (`andy` by default). Otherwise the LLM summary, the facts, the
journal of past tasks and a persisted queue from the previous try leak into this one, and the bot
resumes old work or answers from stale memory; and an exploration skips the ground the last try went over.

In a lane, this is `node scripts/lane.ts clean <n>` then `start <n>`. Without one, and only when no other
session is testing:

```sh
kill $(lsof -tiTCP:8080 -sTCP:LISTEN); sleep 2        # your MindServer, by its port; the agent dies with it
rm -f bots/andy/memory.json bots/andy/companion.json bots/andy/seen.json bots/andy/built.json  # never events.jsonl: it is the record
MINECRAFT_PORT=<port> node main.js                    # the port found above; run in the background, keep its output
```

Never `pkill -f "node main.js"` or `pkill -f init_agent`: another session may be testing in the same game,
from a worktree, and that kills its bot too. Kill only the process you started: by its port, its pid, or
`scripts/lane.ts stop`.

`events.jsonl` is kept: each agent process opens a new session in it, and `scripts/events.ts`
reads the last one by default.

The world is part of the slate: what an earlier try left around (a field still growing, a pen, a
chest, a dug room) changes what validation says and what the engine plans. Move the bot to ground
no try has touched rather than building over the player's world: `!say /spreadplayers <x> <z> 0 20
false andy`, a few hundred blocks from the last spot.

## Two sessions in one game: lanes

When another session is testing (see the first section), test in a **lane** of your own. `scripts/lane.ts` gives
lane n (1 to 9) everything two tests would otherwise share, out of n alone, without editing `settings.js`:

| Shared | Collision | In lane n |
|---|---|---|
| The bot's name | the game kicks one of the two `andy` | `andy<n>`, its own `bots/andy<n>/` |
| The MindServer's port | 8080 taken | 8080 + n |
| The open chat | a bot alone on its MindServer answers every player it hears (`agent.ts`, `listenToChat`), and the other bot is a player: each one's lines start turns of the other | `only_chat_with`: the bot listens to `liandrox` (ask.ts), `probe<n>` and `--with` players only, and whispers to them |
| The scout's name | two `scout` kick each other | `scout<n>` |
| The ground | a bot nearby is a player to the other, its builds are in its world | `zone`: 2000·n blocks east of 0 0 |

```sh
node scripts/lane.ts start 2 [--port <game port>] [--model <id>]   # port found by lsof when one java listens
node scripts/lane.ts start 2 --log-prompts     # every prompt of its bot and the answer, in bots/andy2/logs: what the model was really told
node scripts/lane.ts zone 2                    # the bot to its own ground, before the first try
node scripts/ask.ts --lane 2 "<message>"       # name and MindServer of the lane
node scripts/scout.ts --lane 2 bot             # its bot, its scout, the game port the lane started on
node scripts/lane.ts clean 2                   # the clean slate: stops the lane, deletes its memory.json, companion.json and seen.json
node scripts/lane.ts start 2                   # and again for the next try
node scripts/lane.ts stop 2                    # at the end; status lists the lanes
```

Its output is in `bots/_lanes/2.log`, its journal in `bots/andy2/events.jsonl` (`events.ts --bot andy2`).
Reload the code with `restart-agent` on the lane's MindServer (8080 + n). A probe for a player in sight logs
in as `probe<n>` (heard already) and is sent with `--as probe<n>`.

What a lane does not separate, and how to live with it:
- **Commands that touch the whole world** (`/time set`, `/weather`, `/gamerule`, `/difficulty`, `/kill @e`,
  any `@a`/`@e` selector): they change the other test too. Do without them, or name your own bot.
- **The model.** One LM Studio instance serves both bots: their turns queue, and each turn of one breaks the
  other's prompt cache (a full prefill of the context each time), so the other session's timings are off.
  For a test that measures time, load a second instance of the model in LM Studio and start the lane with
  `--model <its identifier>`.
- **The machine.** The game, two agents and the model are heavy: keep a parallel test short, and run no test
  suite beside it.
- **The player's chat.** The lane's bot whispers to `liandrox`: the player sees its lines in game.

## Driving the bot

- `node scripts/ask.ts "<message>"` sends a chat message as the player and prints everything the
  bot does until it settles. Exit 0 settled, 2 timeout, 1 MindServer unreachable, 3 settled with an
  error recorded. `--trace` adds every brick, walk, block put down and plan.
- Set the scene first with server commands run by the bot: `!say /tp`, `!say /give`, `!say /clear`,
  `!say /time set day`, `!say /weather clear`.
- Give freely whatever the try is not about. Read the plan (`!plan item`) before starting: every
  step ahead of the one under test is minutes of gathering that prove nothing, so `/give` what
  those steps would fetch or craft (tools, stations, food, materials) until the plan starts where
  the test does. Example: to watch a gallery being dug, give the iron pickaxe, the food and the
  torches rather than let the bot fell trees and smelt iron first.
- Give the tool for whatever the try breaks along the way, in iron or diamond, even when the plan
  does not ask for one: an axe for wood, a shovel for earth, sand and gravel. By hand each block takes seconds, and the run is spent waiting on digs that are not under test.
- Isolate a layer with the debug commands, which bypass the LLM: `!plan item` (planner only),
  `!obtain item n`, `!do pattern ...`, `!build ...`, `!brick <brick> ...` (one gesture), `!state`, `!stop`.
- Reload code without a restart of the game connection: emit `restart-agent` with the bot name on
  the MindServer socket (port 8080). The agent restarts and resumes its persisted queue; the journal
  shows `restart`, `exit`, a new `session`, and `resumed_mid_task` when a task was running.

- A player in sight (for `give`, "at my side", `store` into the player's chest): `ask.ts` only talks as a name, it puts nobody in
  the world. Log a probe in (mineflayer, `auth: "offline"`, a name other than the real player's: that one is taken), `/tp` it
  beside the bot and send with `--as <name>`.
- A double chest by `/setblock`: for `facing=south` the `left` half is at x+1 of the `right` one (else the game opens two single
  chests); the `Items` slots of each half run 0 to 26.

- Seed tools (`locate`): in a lane, `lane.ts start <n> --seed <seed>` (the world's `/seed`) turns them on for that bot alone; without a
  lane, turn `seed_tools` on and put the seed (as text) in `world_seed` of `settings.js` for the run, and put both back after. Real structures: `node scripts/scout.ts run "/execute positioned X 0 Z run locate structure
  #minecraft:village"` (with the `#`; "0 blocks away" when it is real), spawners: `scout.ts find "^spawner$" --radius 150`. Never
  `/tp` the bot to a height inside rock (it suffocates). After touching `triage.ts`, run `scripts/bench-decide.ts`.

## Looking at the world from outside the bot

`node scripts/scout.ts` joins as a second player, a spectator, answers one question and leaves
(two or three seconds). Everything else here goes through the bot; this reads what the game
holds, from chunks just received, and still works when the bot is stuck or deaf to `!stop`.

```sh
node scripts/scout.ts bot                          # where it is, what it stands in and holds, whether it moves
node scripts/scout.ts at 120 64 -30                # the block, its six neighbours, properties, light and sky light
node scripts/scout.ts find "iron_ore|log$" --radius 12   # around the bot, nearest first
node scripts/scout.ts layers --radius 3 --height 2 # the blocks around the bot, one grid per level
node scripts/scout.ts entities cow --radius 24     # mobs, players, items on the ground
node scripts/scout.ts run "/time set day" "/tp andy 0 80 0"   # server commands, without the bot
node scripts/scout.ts built                        # the last build the bot set out to lay, against the world, level by level
```

`built` draws the cells the build was handed (its `laying` record: what was left to put down when the try started), `#` as
planned, `o` missing, `x` wrong, `c` cobblestone (scaffolding left), with the bot as `@`. Look at it whenever a build stalls,
before reading the trace: a missing pillar or a column left standing shows there at a glance.

`find`, `layers` and `entities` are centred on the bot, or on `--around <x> <y> <z>` (with
`--in the_nether`) or `--around <player>`. `--json` on all of them. The light of a solid block is
0: read the light of the air cell next to it. Compare with what the bot believes (`!state`, the
reason of a refusal) when the two may differ: light after digging, water, what a build left.

## Monitoring

Everything goes through the monitor (`src/companion/monitor/`): written to
`bots/<name>/events.jsonl` (one JSON record per line, synchronously, so the lines before a crash are
there), sent live on the MindServer socket as `companion-event`, and run through the watchdog.

Levels: `debug` gestures that went through (bricks, walks, blocks placed, plan changes); `info`
companion reports, failed gestures, rule refusals; `warn` watchdog suspicions, deaths, restarts
mid-task; `error` crashes, a rule or brick that throws, the LLM call failing, disconnections, the
process killed. Warnings and errors carry `context` (position, health, food, air, dimension, task).
The MindServer itself writes `process_exit` when the agent process ends: a hard kill or a crash
loop shows only there.

After a try, start with the summary, then zoom in:

```sh
node scripts/events.ts --summary                  # counts, how each process ended, every warning and error
node scripts/events.ts --level debug --last 80    # the full stream before the end
node scripts/events.ts --type brick --json | jq 'select(.ok == false)'
node scripts/events.ts --sessions all --level warn
```

A session listed with `NO EXIT RECORD` was killed hard (or is still running).

## Reading a warning: which layer to look at

| Warning | Means | Look first at |
|---|---|---|
| `stuck` | task running, no stride and no working gesture for 90 s | the last `plan` and failing `brick`/`path` records; the composition running |
| `adrift` | task running, the body travelled 24 blocks in a minute with no walk under way and no gesture traced | the context of the warning: `doing` (the gesture inside which it went silent), `keys` (a key left held down) |
| `long_walk` | one walk going on for a minute with nothing else heard (a swim: two blocks a second); said again every minute | nothing wrong by itself: the speed and the distance covered say whether the walk is worth it |
| `no_progress` | moving and acting for 5 min, nothing gained | exploring targets, the knowledge table for that item |
| `failing_loop` | same brick on the same target, or same walk, failing 3 times in 60 s | the composition that retries; reach and tool choice |
| `refusal_loop` | a rule of caution refusing the same act again and again | whoever plans the act: planners should not ask what a rule refuses |
| `plan_churn` | 8 plan changes with nothing gained | the planner's model (an operator's `needs`, a knowledge line) and `keepCourse` |
| `broken_promise` | validated by the dry run, then blocked for a reason it should have seen | `validate.ts` / `dry_run.ts` against the operator or knowledge line |
| `rejected_twice` | the LLM gave two invalid turns in a row | the prompt vocabulary and the REJECTED message |
| `blocked` | the process did nothing else for seconds; past ~15 s the game drops the bot (`lost connection: Timed out` in the game's `logs/latest.log`) | synchronous work over the world: perception scans (`nearestOfEach`), dry runs in `validate.ts`; the `stall` record just before it says where the thread stood (`monitor/stall.ts`, past 5 s) |
| `hurt`, `low_health`, `starving`, `drowning`, `died` | the body | standing goals and defence in the engine |

Fix at the layer where the fault is (see CLAUDE.md), then try again from a clean slate.

## Not done yet (ideas worth proposing when a test needs them)

- A periodic vitals record in the journal (position, health, food, held item, task), not only in
  the context of warnings.
- Replayable scenarios: a setup of `/tp` and `/give` commands plus a message, rerun with `ask.ts`
  as live regression tests beside `fake_game.ts`.
- A live panel in the MindServer UI fed by `companion-event`; `render_bot_view: true` in
  `settings.js` shows the bot's view in a browser (heavy).
