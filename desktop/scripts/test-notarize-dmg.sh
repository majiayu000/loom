#!/bin/sh
set -eu

script=${1:-$(dirname "$0")/notarize-dmg.sh}
run_case() {
  rc=0
  # Use a separate shell so the caller's status check does not suppress set -e.
  output=$(RECEIPT="$1" SUBMIT_RC="$2" sh -c '
    script=$1
    export APPLE_API_KEY=fixture APPLE_API_ISSUER=fixture APPLE_API_KEY_PATH="$script"
    xcrun() {
      printf "call:%s:%s\n" "$1" "$2" >&2
      if [ "$1:$2" = notarytool:submit ]; then
        printf "%s\n" "$RECEIPT"
        return "$SUBMIT_RC"
      fi
    }
    # Both -f checks use this regular file. No DMG, signing key or Apple tool is used.
    set -- "$script"
    . "$script"
  ' sh "$script" 2>&1) || rc=$?
}
expect() {
  case "$output" in *"$1"*) ;; *) printf 'missing %s in:\n%s\n' "$1" "$output" >&2; exit 1;; esac
}
reject() {
  case "$output" in *"$1"*) printf 'unexpected %s in:\n%s\n' "$1" "$output" >&2; exit 1;; esac
}

for status in 'In Progress' Accepted; do
  receipt=$(printf '{"id":"fixture-123","status":"%s"}' "$status")
  run_case "$receipt" 75
  [ "$rc" -eq 75 ]
  expect "$receipt"
  expect 'exited with status 75'
  reject 'call:stapler:'
  reject 'call:notarytool:log'
done

run_case '' 69
[ "$rc" -eq 69 ]
expect 'exited with status 69'
reject 'call:stapler:'

run_case '{"id":"fixture-123","status":"Invalid"}' 0
[ "$rc" -eq 1 ]
expect 'call:notarytool:log'
reject 'call:stapler:'

run_case '{"id":"fixture-123","status":"Accepted"}' 0
[ "$rc" -eq 0 ]
expect 'call:stapler:staple'
expect 'call:stapler:validate'
