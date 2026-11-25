#!/bin/sh
# Builds src/companion/seedtools.wasm: cubiomes and its Rust door (wasm/seedtools), as one WebAssembly
# module the companion loads in Node. Only whoever changes the module needs this: the built file is
# kept in the repository, and running the bot needs neither Rust nor a C compiler.
#
# Needs Rust with the wasm32-wasip1 target (`rustup target add wasm32-wasip1`). The C compiler for
# WebAssembly is wasi-sdk, downloaded once into wasm/seedtools/.toolchain at a pinned version and
# checked against its hash. On Windows, run this from WSL.
set -eu

SDK_VERSION=34
case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) SDK_NAME=arm64-macos; SDK_SHA=9c59398106b417f8f14913380fdf0097a8cc0ff4af9eb3ce0065a859e88d49e9 ;;
    Darwin-x86_64) SDK_NAME=x86_64-macos; SDK_SHA=87d27fa8adc68dee59bfbf2e22a6d34ef717c34d6bf1d8af2a56fc929d9ce0eb ;;
    Linux-aarch64) SDK_NAME=arm64-linux; SDK_SHA=f7e243dff54d60bcc576e94d6166b69f410f2500ae4a9ceef34315be10e77971 ;;
    Linux-x86_64) SDK_NAME=x86_64-linux; SDK_SHA=b761e3a0721dbae9c09a0059e5fdb2bf917d1b4a8a7b430fb3b5aafb0984b2c4 ;;
    *) echo "No wasi-sdk is pinned for $(uname -s)-$(uname -m)." >&2; exit 1 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CRATE="$ROOT/wasm/seedtools"
TOOLCHAIN="$CRATE/.toolchain"
SDK="$TOOLCHAIN/wasi-sdk-$SDK_VERSION.0-$SDK_NAME"
PATH="$HOME/.cargo/bin:$PATH"

command -v cargo >/dev/null || { echo "cargo is not installed: see https://rustup.rs" >&2; exit 1; }

if [ ! -x "$SDK/bin/clang" ]; then
    mkdir -p "$TOOLCHAIN"
    ARCHIVE="$TOOLCHAIN/wasi-sdk.tar.gz"
    if [ ! -f "$ARCHIVE" ]; then
        curl -fL "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-$SDK_VERSION/wasi-sdk-$SDK_VERSION.0-$SDK_NAME.tar.gz" -o "$ARCHIVE"
    fi
    echo "$SDK_SHA  $ARCHIVE" | shasum -a 256 -c - >&2 || { echo "The wasi-sdk archive does not match its pinned hash." >&2; exit 1; }
    tar xzf "$ARCHIVE" -C "$TOOLCHAIN"
fi

export CC_wasm32_wasip1="$SDK/bin/clang"
export AR_wasm32_wasip1="$SDK/bin/llvm-ar"
export CFLAGS_wasm32_wasip1="--sysroot=$SDK/share/wasi-sysroot"

cargo build --release --target wasm32-wasip1 --manifest-path "$CRATE/Cargo.toml"
cp "$CRATE/target/wasm32-wasip1/release/seedtools.wasm" "$ROOT/src/companion/seedtools.wasm"
ls -l "$ROOT/src/companion/seedtools.wasm"
shasum -a 256 "$ROOT/src/companion/seedtools.wasm"
