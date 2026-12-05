# companion-rs: the companion bot in Rust

The same bot as `src/companion/`, with everything that decides written in Rust. The Node bot
(`main.js`, `src/`) is untouched and still runs: the two are two programs over the same game, and
never run together for one bot.

Read the root `CLAUDE.md` first: the layers, the design rules and the intent are the same here. This
page only says what differs.

## What is where

| Layer of `CLAUDE.md` | Here | Language |
|---|---|---|
| 1 Hands and rules, 2 Bricks, 3 Compositions | `src/companion/bricks`, `src/companion/compositions`, reused as they are by `body/` | TypeScript |
| 8 Adapter | `body/` (the ports served over a socket) and `crates/bridge` (the same ports, asked from Rust) | both |
| 4 Engine | `crates/engine` | Rust |
| 5 Tasks, 6 Patterns | `crates/vocab` (the vocabulary and the tables everything shares), `crates/tasks` (schema, validate, patterns) | Rust |
| 7 Brain and companion loop, memory, monitor | `crates/companion` | Rust |
| The seed tools | `crates/seed`, over `wasm/seedtools` linked natively (no WebAssembly here) | Rust |
| The program: settings, profile, model server, wiring | `crates/bot` | Rust |

A crate depends only on the crates of the layers below it (`Cargo.toml` of each): what `CLAUDE.md`
asks of the layers is held by the compiler here.

## The one seam with TypeScript

mineflayer, its path-finder and Mindcraft's skills are JavaScript, and the hands, bricks and
compositions are written against them, call after call. They stay where they are. The cut is made
where `src/companion/adapter.ts` already made it: the two typed ports `WorldView` (read the world)
and `Skills` (one gesture, which resolves when it ends).

- `body/` is a small Node program: it logs the mineflayer bot in, builds the ports with
  `createWorldView` and `createSkills` of `adapter.ts`, and serves them on a local socket. It holds no
  logic of its own and takes no decision. The Rust bot starts it and stops it: nobody runs it by hand.
- `crates/bridge` implements the traits `vocab::WorldView` and `vocab::Skills` by asking the body.
  Nothing else in Rust knows that a body exists.
- `body/protocol.ts` and `crates/bridge/src/protocol.rs` describe the same messages. A change to one
  is a change to the other.
- The game data (`minecraft-data`) is a Node package: the body sends what `game_data.ts` derives from
  it once, when it connects (`body/game_data_dump.ts`). `fixtures/game_data_1.21.1.json` is the same
  dump, kept for the tests (`node body/dump_fixture.ts` writes it again).

## Running it

```sh
cd companion-rs
cargo run --release -p bot                          # the first profile of settings.js
cargo run --release -p bot -- --profile ../andy.json # or this one
```

Needs Node 22.18 or later on the path for the body (`NODE=/path/to/node` otherwise) and the
repository's `npm install`. The Node bot must not be running: this one opens the MindServer port
itself. It reads the same `settings.js`, the same profiles and the same `bots/<name>/` as the Node
bot, and the same environment variables as `main.js` (`MINECRAFT_PORT`, `MINDSERVER_PORT`, `PROFILES`,
`MAX_MESSAGES`, `LOG_ALL`, `SETTINGS_JSON`). `--load-memory` takes up the conversation and the queue
of the last run; `--init-message` replaces the one of the settings.

`cargo test --workspace --all-features` runs every test; `cargo run -p tasks --bin check-pattern --
file.json` is `scripts/check-pattern.ts`.

## What the program is made of (`crates/bot`)

- **One process, one bot.** `main.rs` is what `agent.ts` and `main.js` are to the Node bot: it starts
  the body (`launch.rs`), loads the profile (`profile.rs`) and the settings (`settings.rs`), and hands
  what it hears to the companion. One profile per process: for two bots, two processes on two
  MindServer ports.
- **Its own MindServer** (`mindserver.rs`): the socket events and HTTP routes of
  `src/mindcraft/mindserver.js`, for this one bot, so that `scripts/ask.ts`, the web page and the
  desktop app drive it as they drive the Node one. Not served: creating, destroying and starting other
  agents, and the talk between bots. Item textures are found by the body (`minecraft-assets` is a Node package).
- **The model** (`model.rs`) speaks to OpenAI-compatible servers only (LM Studio, vLLM, Ollama,
  OpenAI, OpenRouter). The other providers of `src/models/` are the Node bot's.
- **An end, and another life** (`ending.rs`): the exit codes are the Node agent's (0 a stop, 1 an end
  that deserves a restart, more a final one) and so is the rule against crash loops (ten seconds).
  There is no second process to watch the first: the bot writes its own `process_exit` record and
  becomes a fresh copy of itself, started with `--load-memory`.
- **Left to the Node bot:** the eyes (`!look`), translation (`language`), speech (`speak`), the browser viewer.

## Faults found on the way

The port read every line of the TypeScript, and what it found wrong was fixed on both sides at once,
each with a test of the same name in both languages. Two were looked at and left, on both sides:

- `engine.ts`: `perform` drops the code of a failed `put`. It is how a station that would not go down
  on one side is tried on another, then made from the bags.
- `validate.ts`: a top-level `build` of "water" or "fire" is accepted. The `nether_portal` pattern of
  the library lights its frame with such a step.

## Conventions of the port

The Rust code is a port, file for file, of the TypeScript it replaces: `src/companion/engine/planner.ts`
is `crates/engine/src/planner.rs`, a function `mayTake` is `may_take`, and the comments (English
prose that says *why*) come along. Behaviour is not redesigned on the way: a fault found in the
TypeScript is fixed on both sides, never on one only.

- **Same data on disk and on the wire.** `bots/<name>/companion.json`, `events.jsonl`, the pattern
  files and the turn the model writes are read and written by both bots: every serialised type keeps
  the field names and shapes of the TypeScript (`#[serde(rename_all = "camelCase")]`, tagged enums on
  the same field, an absent optional field stays absent: `skip_serializing_if`).
- **Order is behaviour.** A JavaScript `Map`, `Set` or object iterates in insertion order and the
  planner's choices follow from it: use `indexmap::IndexMap` / `IndexSet` wherever the TypeScript
  iterates one, never `HashMap`. `Array.prototype.sort` is stable: `sort_by`, never `sort_unstable`.
- **Numbers.** Coordinates and counts are `i64`, distances and anything fractional `f64`.
- **One thread.** The companion is single-threaded like the Node bot: `Rc`, `RefCell`, no `Send`
  bound, a `current_thread` tokio runtime. Reading the world is synchronous (`WorldView`, `&self`);
  a gesture is `async` (`Skills`, `#[async_trait(?Send)]`). Never hold a `RefCell` borrow across an `.await`.
- **Time and chance** go through what the TypeScript injects (a clock or a random source passed in);
  where it calls `Date.now()` directly and a test depends on it, pass a clock.
- **Tests come along.** Each `*.test.ts` of a ported file is ported with it, test for test, same
  names (in snake_case) and same assertions, against the fake game (`engine::fake_game`, behind the
  feature `fake`). A test that cannot be ported is listed in the port's report, never dropped silently.
- **Compared with the TypeScript, not only with itself.** The planner, the expansion of patterns and
  the validation of turns are replayed on answers recorded from the Node code (`crates/*/fixtures`,
  each with the script that writes it). Fixtures are compared as parsed JSON, never byte for byte.
- **Across the seam, test with a fake.** `crates/bridge/tests/fake_body.rs` is a body of twenty lines;
  the MindServer is tested with the repository's own socket.io client, the model client against a fake server.
- **Lints:** nothing here is given the `deny` level for code that compiles.
