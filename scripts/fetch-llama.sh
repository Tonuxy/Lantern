#!/usr/bin/env bash
# Downloads llama.cpp at the exact version Lantern was built and tested with.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
commit="$(tr -d '[:space:]' < "$root/vendor/LLAMA_CPP_COMMIT")"
dest="$root/vendor/llama.cpp"
rm -rf "$dest"; mkdir -p "$dest"
git -C "$dest" init -q
git -C "$dest" fetch -q --depth 1 https://github.com/ggml-org/llama.cpp "$commit"
git -C "$dest" checkout -q FETCH_HEAD
rm -rf "$dest/.git"
echo "llama.cpp $commit is ready."
