<h1 align="center">Minecraft AI Companion</h1>

<p align="center">
  A Minecraft companion bot driven by an LLM that runs <b>on your own machine</b>.<br>
  The model decides <i>what</i> to do, a deterministic engine decides <i>how</i>.
</p>

<p align="center">
  <a href="#what-you-need">What you need</a> |
  <a href="#download">Download</a> |
  <a href="#play">Play</a> |
  <a href="#why-this-fork">Why this fork</a> |
  <a href="#fine-tuning">Fine tuning</a> |
  <a href="#credits">Credits</a>
</p>

Ask it in the chat, in your own words, for an iron pickaxe, a fenced pen of 7 by 5, a wheat field, a nether portal or
to follow you into the Nether: the bot answers, plans the whole chain (wood, table, stone, furnace, ore...) and does it
beside you in your survival world. No API key, no account, nothing leaves your computer.

## What you need

- **Minecraft Java Edition 26.1.** For now it is the only version the bot plays: a world of another version is refused.
- **A machine with 16 GB of memory**, about 8 GB of them for the model. On a PC the model has to fit in the memory of
  the graphics card to answer in a couple of seconds. With 32 GB or more, a larger model understands more requests:
  [MODELS.md](MODELS.md) compares them.
- **6 GB of disk** for the recommended model, downloaded at the first start.

## Download

The desktop app, **MindMine**, holds everything: the bot, Node and the server of the model.

| System | Download | State |
|---|---|---|
| macOS (Apple Silicon) | [mindmine-macos-arm64.zip](https://github.com/giboin/minecraft-ai-companion/releases/latest/download/mindmine-macos-arm64.zip) | the one the project is developed and tested on |
| Windows (x64) | [mindmine-windows-x64.zip](https://github.com/giboin/minecraft-ai-companion/releases/latest/download/mindmine-windows-x64.zip) | built by the CI, little tested |
| Linux (x64) | [mindmine-linux-x64.tar.gz](https://github.com/giboin/minecraft-ai-companion/releases/latest/download/mindmine-linux-x64.tar.gz) | built by the CI, little tested |

All versions are on the [releases page](https://github.com/giboin/minecraft-ai-companion/releases).

- **macOS:** the app is not notarized by Apple. At the first start macOS refuses it: open *System Settings > Privacy &
  Security* and choose *Open Anyway*.
- **Windows:** unzip the folder and start `mindmine.exe`; SmartScreen may ask to confirm (*More info > Run anyway*).
- **Linux:** untar and start `./mindmine/mindmine`. The model runs on the graphics card through Vulkan.

## Play

1. Start MindMine. At the first start it offers to download the recommended model (`andy-4.2`, 5.6 GB), or takes a
   GGUF file you already have (those of LM Studio are found by themselves).
2. In Minecraft, open your world to LAN (*Esc > Open to LAN*).
3. In MindMine, click **Join a world** and pick yours: the bot comes in.
4. Talk to it in the game chat.

## Why this fork

[Mindcraft](https://github.com/mindcraft-bots/mindcraft) lets an LLM play Minecraft by choosing commands, or writing
code, action after action. With a large hosted model it does remarkable things; with a small local one, the bot
forgets a step, loops, or digs under its own feet. This fork keeps Mindcraft's body and delegates much less to the AI,
so that the bot is more useful and more pleasant to play with:

- **The model only picks tasks.** One schema-constrained call per message: `obtain`, `build`, `breed`, `goto`... never
  a gesture. A small local model is enough, and it answers in about two seconds.
- **A deterministic engine does the rest.** A planner searches backwards from the goal through tables of game
  knowledge (recipes, tools, what an item does on a block), then acts brick by brick and looks at the world again
  after each one.
- **Reflexes of the body.** Fireballs struck back at the ghast, shelter from what cannot be fought, armor put on, a
  torch where it is dark: none of it waits for the model.
- **Rules of caution** enforced under every action: your chests are not broken, farmland is not trampled, nothing is
  dug under sand.
- **Nothing promised unchecked.** Each request is planned as a dry run before the bot says yes; a refusal tells the
  model what to ask you instead.
- **Patterns as data.** A pen, a field, a portal are parameterisable JSON; your own (a cow farm, a starter base) are
  JSON too, easy for an AI to write and checked by `node scripts/check-pattern.ts`.
- **It survives restarts.** The queue, the places and the blocks the bot put down are saved as they are decided.

[CLAUDE.md](CLAUDE.md) describes the architecture layer by layer.

## Run from the sources

```sh
npm install        # Node 26: the bot imports its TypeScript files as they are
node main.js       # joins the LAN world on the port of settings.js
```

The profile is `andy.json`. `npm run check` and `npm test` check the bot; the desktop app lives in `mindmine/` (Flutter) and is
released by `.github/workflows/release.yml` when a tag `v*` is pushed.

## Fine tuning

The app works with its defaults. To go further:

| Topic | Page |
|---|---|
| Choosing a local model | [MODELS.md](MODELS.md): the supported models, measured against each other |
| Other models and bot profiles | [doc/models-and-profiles.md](doc/models-and-profiles.md): hosted APIs, persona and prompts, embeddings, voice |
| Playing on an online server | [doc/online-servers.md](doc/online-servers.md) |
| Running the bot in Docker | [doc/docker.md](doc/docker.md) |
| Benchmark tasks | [doc/benchmark-tasks.md](doc/benchmark-tasks.md), [minecollab.md](minecollab.md) |
| Troubleshooting | [FAQ.md](FAQ.md) |

## How it is made

| Topic | Page |
|---|---|
| Architecture and design rules | [CLAUDE.md](CLAUDE.md) |
| The bot's eyes | [VISION.md](VISION.md): what was measured, why they are not wired to the model |
| Decision models for the brain | [DECISION_MODELS.md](DECISION_MODELS.md) |
| A Rust port | [doc/rust-port.md](doc/rust-port.md): tried, measured, dropped |

## Credits

This project stands on the work of others, and would not exist without it:

- **[Mindcraft](https://github.com/mindcraft-bots/mindcraft)** (Kolby Nottingham, Max Robinson and contributors): the
  project this one is forked from, with its agent, its MindServer, its skills and its model adapters. Its paper:
  [Collaborating Action by Action: A Multi-agent LLM Framework for Embodied Reasoning](https://arxiv.org/abs/2504.17950).
- **[Mineflayer](https://github.com/PrismarineJS/mineflayer)** and the [PrismarineJS](https://github.com/PrismarineJS)
  family (`minecraft-data`, `minecraft-assets`, `prismarine-viewer`, `prismarine-physics`): the Minecraft client
  written in JavaScript that is the bot's body, and the game data its knowledge tables are built from.
- **[mineflayer-pathfinder](https://github.com/PrismarineJS/mineflayer-pathfinder)**: every walk of the bot, and
  `mineflayer-pvp`, `mineflayer-collectblock`, `mineflayer-auto-eat`, `mineflayer-armor-manager` beside it.
- **[Andy-4.2](https://huggingface.co/Mindcraft-CE/Andy-4.2-GGUF)** by Sweaterdog and Mindcraft-CE: the small model
  tuned for Minecraft that the bot is tested with.
- **[llama.cpp](https://github.com/ggml-org/llama.cpp)** serves the model inside the app.
- **[Flutter](https://flutter.dev/)** for the desktop app, **[Node.js](https://nodejs.org/)** inside it.
- **[minecraft.wiki](https://minecraft.wiki/)** for the pages the bot reads when a question needs them.

Not affiliated with Mojang or Microsoft. Released under the [MIT license](LICENSE), as Mindcraft is.
