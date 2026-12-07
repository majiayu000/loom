#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -sm)" == "Linux x86_64" ]]; then
  # Keep crate, file, and line diagnostics without embedding the runner's cache path.
  registry_sources=$(realpath -m -- "${CARGO_HOME:-$HOME/.cargo}/registry/src")
  separator=$'\x1f'
  if [[ ! ${CARGO_ENCODED_RUSTFLAGS+x} ]]; then
    plain_rustflags="${RUSTFLAGS:-}"
    read -r -a rustflags <<< "${plain_rustflags//$'\n'/ }"
    CARGO_ENCODED_RUSTFLAGS=$(IFS="$separator"; printf '%s' "${rustflags[*]}")
  fi
  CARGO_ENCODED_RUSTFLAGS="${CARGO_ENCODED_RUSTFLAGS:+$CARGO_ENCODED_RUSTFLAGS$separator}--remap-path-prefix=$registry_sources=/cargo"
  export CARGO_ENCODED_RUSTFLAGS
fi

exec "$@"
