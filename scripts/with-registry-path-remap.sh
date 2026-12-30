#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -sm)" == "Linux x86_64" ]]; then
  # Keep crate, file, and line diagnostics without embedding the runner's cache path.
  registry_sources=$(realpath -m -- "${CARGO_HOME:-$HOME/.cargo}/registry/src")
  separator=$'\x1f'
  if [[ "$registry_sources" == *"$separator"* ]]; then
    printf '%s\n' 'Cargo registry path contains the encoded argument separator' >&2
    exit 1
  fi
  if [[ ! ${CARGO_ENCODED_RUSTFLAGS+x} ]]; then
    # Match Cargo: split RUSTFLAGS on literal ASCII spaces, then trim
    # Unicode White_Space from each token (not embedded whitespace).
    CARGO_ENCODED_RUSTFLAGS=$(python3 - <<'PY'
import os

whitespace = "\t\n\v\f\r \u0085\u00a0\u1680" + "".join(map(chr, range(0x2000, 0x200b))) + "\u2028\u2029\u202f\u205f\u3000"
flags = [flag.strip(whitespace) for flag in os.environ.get("RUSTFLAGS", "").split(" ")]
if any("\x1f" in flag for flag in flags):
    raise SystemExit("RUSTFLAGS contains the encoded argument separator")
print("\x1f".join(flag for flag in flags if flag), end="")
PY
)
  fi
  CARGO_ENCODED_RUSTFLAGS="${CARGO_ENCODED_RUSTFLAGS:+$CARGO_ENCODED_RUSTFLAGS$separator}--remap-path-prefix=$registry_sources=/cargo"
  export CARGO_ENCODED_RUSTFLAGS
fi

exec "$@"
