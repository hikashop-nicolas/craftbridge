#!/bin/sh
# Builds the PDF engine to wasm from the exact fork commit in pdfcraft.rev and writes wasm/pdf/.
# Needs: git, sha256sum or shasum, a Rust toolchain with the wasm32-unknown-unknown target, wasm-bindgen-cli at the
# version in the engine's Cargo.lock, and (optionally) wasm-opt from binaryen 133 or newer (SKIP_WASM_OPT=1 leaves it out).
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
rev=$(tr -d '[:space:]' < "$here/pdfcraft.rev")
src="${PDFCRAFT_SRC:-$here/vendor/pdfcraft}"

# A folder that already holds build output (a CI cache of target/) is not a clone yet: start the repository in place.
if [ ! -d "$src/.git" ]; then
  git init --quiet "$src"
  git -C "$src" remote add origin https://github.com/hikashop-nicolas/pdfcraft.git
fi
git -C "$src" fetch --quiet origin "$rev"
git -C "$src" checkout --quiet --detach "$rev"

want=$(awk '/^name = "wasm-bindgen"$/ { getline; gsub(/[^0-9.]/, "", $0); print; exit }' "$src/Cargo.lock")
have=$(wasm-bindgen --version 2>/dev/null | awk '{print $2}' || true)
if [ "$want" != "$have" ]; then
  if [ "${INSTALL_WASM_BINDGEN:-}" = 1 ]; then
    cargo install wasm-bindgen-cli --version "$want" --locked --force
  else
    echo "wasm-bindgen-cli $have does not match the engine's $want (cargo install wasm-bindgen-cli --version $want --locked, or set INSTALL_WASM_BINDGEN=1)" >&2
    exit 1
  fi
fi

"$here/scripts/prepare-fonts.sh"
input="$here/vendor/fonts-input"

# The Japanese, Chinese, Korean, Arabic, Thai and Hebrew faces are files the host loads (the CJK ones shared with
# the deck module), not data in the module. Devanagari is left out altogether: the engine can't add Devanagari text yet, and
# its only other use (signature status captions in Hindi) never comes up, as nothing passes Hindi captions. pdfcraft-edit is named too so its LSTM line breaking (0.3 MB of data instead of
# 1.8 MB of dictionaries) can be turned on: cargo takes a dependency's feature only for a package it builds.
. "$here/scripts/size-profile.sh"
(cd "$src" && CRAFT_FONTS_EXTERNAL_CJK=1 CRAFT_FONTS_EXTERNAL=Arab,Thai,Deva,Hebr CRAFT_FONTS_DIR="$input" CARGO_PROFILE_RELEASE_LTO=fat CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 cargo build -p pdfcraft-wasm --target wasm32-unknown-unknown --release --locked \
  -p pdfcraft-edit --features pdfcraft-edit/lstm-line-break $SIZE_CONFIG)
out="$here/wasm/pdf"
rm -rf "$out"
# No default module path: the worker loads the brotli copy, so a bundler must not emit the plain module.
wasm-bindgen --target web --omit-default-module-path --out-dir "$out" --out-name pdfcraft_wasm \
  "${CARGO_TARGET_DIR:-$src/target}/wasm32-unknown-unknown/release/pdfcraft_wasm.wasm"
"$here/scripts/copy-fonts.sh"
if [ -z "${SKIP_WASM_OPT:-}" ] && command -v wasm-opt >/dev/null 2>&1; then
  wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals \
    "$out/pdfcraft_wasm_bg.wasm" -o "$out/pdfcraft_wasm_bg.wasm"
fi
node "$here/scripts/compress-wasm.mjs" "$out/pdfcraft_wasm_bg.wasm"
ls -l "$out"
