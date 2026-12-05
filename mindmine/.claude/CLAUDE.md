MindMine is the desktop app (macOS, Windows, Linux) of the Mindcraft companion
bot of this repo: it lists the agents, shows their state and sends them the
commands of the player.

The rules of `.claude/rules/` load with this file. The rules of the code load
when you read or change a file that they cover.

# App

- **launch** To launch the app, run `flutter run -d macos` in
  `apps/mindmine_app`. The app shows agents only when a MindServer runs on
  `http://localhost:8080`: `node main.js` at the root of the repo starts it.
- **checks** Run `melos run check` in this folder. The `npm` scripts of the
  repo do not see this folder.

# Limit with the bot

- **remote control** The app is a remote control of the MindServer
  (`src/mindcraft/mindserver.js`). It shows what the server sends and it sends
  commands. It makes no decision of the bot and it knows no rule of the game.
- **one contract** The socket events and the HTTP routes of the MindServer
  are the only link. The app does not import, read or write a file of the
  bot (`src/`, `bots/`, the profiles, `settings.js`). One exception: a
  profile file that the player selects goes to the server as it is.
- **missing data** When the app needs a value or a command that the server
  does not give, add an event or a route to the MindServer. Do not compute
  the value in Dart and do not copy a table of the bot.
- **start of the bot** When the app starts the bot or the model, it starts
  them as separate processes and talks to them through the same contract.
