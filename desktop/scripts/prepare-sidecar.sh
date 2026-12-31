#!/bin/sh
set -eu
repo=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
target=${1:-$(rustc -vV | sed -n 's/^host: //p')}
cargo build --manifest-path "$repo/Cargo.toml" --locked --release --bin loom --target "$target" --target-dir "$repo/target"
suffix=
case "$target" in *windows*) suffix=.exe;; esac
mkdir -p "$repo/desktop/binaries"
destination="$repo/desktop/binaries/loom-$target$suffix"
if [ -d "$destination" ]; then
  printf 'sidecar destination is a directory: %s\n' "$destination" >&2
  exit 1
fi
# Stage beside the destination so a copy failure cannot truncate the last build.
staged=$(mktemp "$repo/desktop/binaries/.loom-sidecar.XXXXXX")
trap 'rm -f "$staged"' 0
trap 'exit 1' HUP INT TERM
cp -p "$repo/target/$target/release/loom$suffix" "$staged"
mv -f "$staged" "$destination"
