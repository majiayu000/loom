#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/e2e-envelope.sh"

base='{"ok":true,"request_id":"req-1","version":"1.0","data":{},"error":null}'
failure='{"ok":false,"request_id":"req-1","version":"1.0","data":{},"error":{"code":"BAD","message":"bad input"}}'
assert_envelope "$base" success true
assert_envelope "$failure" failure false

reject() {
  local body="$1" expected="$2"
  if (assert_envelope "$body" fixture "$expected") >/dev/null 2>&1; then
    echo "Invalid envelope passed: $body" >&2
    exit 1
  fi
}
for filter in '.ok = "true"' 'del(.error)' '.error = "null"' 'del(.data)' '.request_id = true' '.version = 2'; do
  reject "$(jq -c "$filter" <<<"$base")" true
done
for filter in '.ok = "false"' 'del(.error)' '.error = null' '.error.code = null' '.error.message = false' '.data = {"partial":1}'; do
  reject "$(jq -c "$filter" <<<"$failure")" false
done
reject "$base"$'\n'"$base" true
reject "" true
echo "agent envelope fixtures: passed"
