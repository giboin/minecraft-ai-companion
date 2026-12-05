#!/bin/sh
# Puts llama-server and its libraries in the app, and signs them: the app
# starts it as another process to serve the model.
set -e

SOURCE="$SRCROOT/llama"
DESTINATION="$BUILT_PRODUCTS_DIR/$CONTENTS_FOLDER_PATH/Helpers/llama"

if [ ! -x "$SOURCE/llama-server" ]; then
  (cd "$SRCROOT/.." && "$FLUTTER_ROOT/bin/dart" run tool/fetch_llama_server.dart)
fi

rm -rf "$DESTINATION"
mkdir -p "$DESTINATION"
cp -R "$SOURCE/" "$DESTINATION"
# The signature of the app refuses a file that is not code in Helpers.
mv "$DESTINATION/LICENSE" \
  "$BUILT_PRODUCTS_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/llama-LICENSE"

IDENTITY="${EXPANDED_CODE_SIGN_IDENTITY:--}"
find "$DESTINATION" -type f -name "*.dylib" -exec \
  codesign --force --sign "$IDENTITY" --timestamp=none {} \;
# The hardened runtime refuses libraries with no team: an ad hoc signature
# has none.
RUNTIME_OPTIONS=""
if [ "$IDENTITY" != "-" ]; then
  RUNTIME_OPTIONS="--options runtime"
fi
# The sandbox of the app passes to a child only when the child asks for it.
codesign --force --sign "$IDENTITY" --timestamp=none $RUNTIME_OPTIONS \
  --entitlements "$SRCROOT/Runner/ModelServer.entitlements" \
  "$DESTINATION/llama-server"
