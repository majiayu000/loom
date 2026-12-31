#!/usr/bin/env bash
# Shared by the real agent scenarios and the offline envelope fixtures.
assert_envelope() {
  local body="$1" label="$2" expected_ok="$3"
  if ! printf '%s' "$body" | jq -es --argjson expected "$expected_ok" '
    def identifier: type == "string" and length > 0 and . != "null";
    length == 1 and (.[0] |
      type == "object" and
      .ok == $expected and
      (.request_id | identifier) and (.version | identifier) and
      has("data") and has("error") and
      (if $expected then .error == null
       else .data == {} and (.error | type == "object" and
         (.code | identifier) and (.message | type == "string"))
       end))
  ' >/dev/null; then
    echo "FAILED [$label]: invalid CLI envelope (expected ok=$expected_ok): $body" >&2
    exit 1
  fi
}
