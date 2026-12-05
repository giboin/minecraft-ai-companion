#!/bin/sh
# Copies what the bot needs to run into a folder: its code, its profiles and the packages it loads.
# A client that ships the bot (the desktop app) calls this and starts `main.js` of that folder with
# its own Node: what belongs in the bundle is decided here, never in a client.
#
#   scripts/bundle-bot.sh <destination>
set -e

if [ -z "$1" ]; then
  echo "usage: scripts/bundle-bot.sh <destination>" >&2
  exit 1
fi
SOURCE="$(cd "$(dirname "$0")/.." && pwd)"
DESTINATION="$1"
if [ ! -d "$SOURCE/node_modules" ]; then
  echo "error: run npm install first: the bot has no packages" >&2
  exit 1
fi
mkdir -p "$DESTINATION"

# Left out, most of the weight of node_modules:
# - what only the checks of the repo use (the compiler, the linter, patch-package);
# - the versions of the Bedrock edition: the bot plays Java, and minecraft-data reads a version when
#   asked (its `common` folder is read at load, so it stays);
# - the eyes (`allow_vision`, `render_bot_view`): prismarine-viewer with its textures, three and the
#   native modules that draw off screen. They need a build of `gl` that a bundle cannot count on, so
#   they stay a feature of a bot run from the repo;
# - the textures the MindServer never serves: it gives icons of items and blocks, not mobs or menus;
# - the game data and the textures of the versions the bot does not play (scripts/bundle-versions.mjs);
# - the packages mineflayer-utils was built with, which its code never loads.
NODE="${NODE:-node}"
VERSION_EXCLUDES="$(mktemp)"
trap 'rm -f "$VERSION_EXCLUDES"' EXIT
"$NODE" "$SOURCE/scripts/bundle-versions.mjs" excludes > "$VERSION_EXCLUDES"

rsync -a --delete --delete-excluded \
  --exclude-from "$VERSION_EXCLUDES" \
  --exclude "/node_modules/.bin" \
  --exclude "/node_modules/.cache" \
  --exclude "/node_modules/typescript" \
  --exclude "/node_modules/@typescript" \
  --exclude "/node_modules/@types" \
  --exclude "/node_modules/eslint" \
  --exclude "/node_modules/@eslint" \
  --exclude "/node_modules/patch-package" \
  --include "/node_modules/minecraft-data/minecraft-data/data/bedrock/common/***" \
  --exclude "/node_modules/minecraft-data/minecraft-data/data/bedrock/*" \
  --exclude "/node_modules/prismarine-viewer" \
  --exclude "/node_modules/three" \
  --exclude "/node_modules/three.meshline" \
  --exclude "/node_modules/gl" \
  --exclude "/node_modules/canvas" \
  --exclude "/node_modules/node-canvas-webgl" \
  --include "/node_modules/minecraft-assets/minecraft-assets/data/*/blocks/***" \
  --include "/node_modules/minecraft-assets/minecraft-assets/data/*/items/***" \
  --exclude "/node_modules/minecraft-assets/minecraft-assets/data/*/*/" \
  --exclude "/node_modules/mineflayer-utils/node_modules" \
  --exclude "*.test.ts" \
  "$SOURCE/main.js" "$SOURCE/settings.js" "$SOURCE/package.json" \
  "$SOURCE/src" "$SOURCE/profiles" "$SOURCE/node_modules" \
  "$DESTINATION/"

"$NODE" "$SOURCE/scripts/bundle-versions.mjs" stubs "$DESTINATION"

# A bundle with a package missing fails here, at the build, not in a player's hands: everything the
# MindServer and an agent load before they join a game is loaded once from the copy.
"$NODE" --input-type=module -e "
await import('$DESTINATION/src/mindcraft/mindserver.js');
await import('$DESTINATION/src/agent/agent.ts');
process.exit(0);
"
