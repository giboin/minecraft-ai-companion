MindMine is the desktop app (macOS, Windows, Linux) of the Mindcraft companion
bot of this repo: it lists the agents, shows their state and sends them the
commands of the player.

The rules of `.claude/rules/` load with this file. The rules of the code load
when you read or change a file that they cover.

# App

- **launch** To launch the app, run `MINDMINE_BACKGROUND=1 flutter run -d
  macos` in `apps/mindmine_app`. The app starts its own MindServer. With
  `MINDMINE_BACKGROUND`, a debug build opens behind the user's windows and
  keeps drawing there: never bring it to the front (`osascript ... frontmost`),
  the user works beside it. marionette lists no error text of a field: find it
  with `scroll_to` and its text.
- **bot** The macOS build puts Node (`tool/fetch_node.dart`, which holds its
  version) and the bot in the app: build again after a change of the bot.
  `scripts/bundle-bot.sh` of the repo tells what the bot needs: change the
  content of the bundle there. The app starts `main.js` with no agent on a
  free port, and the bot writes `bots/` in the data folder of the app. The
  bot keeps there the agents that the app made, and gives them back at the
  next start: the app does not keep a list of agents. To
  use a known port (`scripts/ask.ts --port`), build with
  `--dart-define=MIND_SERVER_PORT=<port>`.
- **other systems** The Linux and Windows builds take Node and
  `llama-server` from the folder of the platform: run both `tool/fetch_*`
  scripts first. Linux bundles the bot at each build, as macOS. Windows
  cannot run the bundle script: it copies `windows/bot`, a bundle made on
  another system.
- **release** A tag `v*` starts `.github/workflows/release.yml` of the repo,
  which builds the three archives. The README of the repo links to their
  names: do not change them.
- **model** The app serves the model of the bot: it starts `llama-server`
  (llama.cpp) on `http://localhost:1234`, the address of a profile with the
  `lmstudio` api. Stop the server of LM Studio first: it uses the same port.
  The models are the GGUF files of the data folder of the app and of
  `~/.lmstudio/models`. The first macOS build fetches `llama-server`
  (`tool/fetch_llama_server.dart`, which holds its version). For a test on
  another port, build with `--dart-define=MODEL_SERVER_PORT=<port>`.
- **checks** Run `melos run check` in this folder. The `npm` scripts of the
  repo do not see this folder.

# Limit with the bot

- **remote control** The app is a remote control of the MindServer
  (`src/mindcraft/mindserver.js`). It shows what the server sends and it sends
  commands. It makes no decision of the bot and it knows no rule of the game.
- **one contract** The socket events and the HTTP routes of the MindServer
  are the only link. The app does not import, read or write a file of the
  bot (`src/`, `bots/`, the profiles, `settings.js`). The app sends only the
  parts of a profile that the player types (a name, a persona): the server
  completes the rest.
- **missing data** When the app needs a value or a command that the server
  does not give, add an event or a route to the MindServer. Do not compute
  the value in Dart and do not copy a table of the bot.
- **start of the bot** The app starts the bot and the model as separate
  processes and talks to them through the same contract.
