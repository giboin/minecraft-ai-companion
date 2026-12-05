#!/bin/sh
# Puts Node and the bot (its code and its packages) in the app, and signs
# them: the app starts the MindServer of the bot as another process.
set -e

NODE_SOURCE="$SRCROOT/node"
NODE_DESTINATION="$BUILT_PRODUCTS_DIR/$CONTENTS_FOLDER_PATH/Helpers/node"
BOT_SOURCE="$SRCROOT/../../../.."
RESOURCES="$BUILT_PRODUCTS_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
BOT_DESTINATION="$RESOURCES/bot"

if [ ! -x "$NODE_SOURCE/node" ]; then
  (cd "$SRCROOT/.." && "$FLUTTER_ROOT/bin/dart" run tool/fetch_node.dart)
fi
rm -rf "$NODE_DESTINATION"
mkdir -p "$NODE_DESTINATION"
cp "$NODE_SOURCE/node" "$NODE_DESTINATION/node"
# The signature of the app refuses a file that is not code in Helpers.
cp "$NODE_SOURCE/LICENSE" "$RESOURCES/node-LICENSE"

# The bot tells what it needs to run.
NODE="$NODE_SOURCE/node" "$BOT_SOURCE/scripts/bundle-bot.sh" "$BOT_DESTINATION"

IDENTITY="${EXPANDED_CODE_SIGN_IDENTITY:--}"
find "$BOT_DESTINATION/node_modules" -type f \
  \( -name "*.node" -o -name "*.dylib" \) -exec \
  codesign --force --sign "$IDENTITY" --timestamp=none {} \;
# The hardened runtime refuses libraries with no team: an ad hoc signature
# has none.
RUNTIME_OPTIONS=""
if [ "$IDENTITY" != "-" ]; then
  RUNTIME_OPTIONS="--options runtime"
fi
# The sandbox of the app passes to a child only when the child asks for it.
codesign --force --sign "$IDENTITY" --timestamp=none $RUNTIME_OPTIONS \
  --entitlements "$SRCROOT/Runner/BotServer.entitlements" \
  "$NODE_DESTINATION/node"
