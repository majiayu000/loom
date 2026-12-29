#!/usr/bin/env bash
set -euo pipefail

if ! command -v jq >/dev/null 2>&1; then
  echo "jq is required" >&2
  exit 1
fi

new_run_id() {
  if command -v uuidgen >/dev/null 2>&1; then
    uuidgen
    return
  fi
  printf '%s-%s-%s' "$(date +%s)" "$$" "$RANDOM"
}

ROOT_BASE="${1:-/tmp/loom-agent-e2e-$(new_run_id)}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOOM_BIN="${LOOM_BIN:-$REPO_ROOT/target/debug/loom}"

if [[ ! -x "$LOOM_BIN" ]]; then
  (cd "$REPO_ROOT" && cargo build -q)
fi

if [[ ! -x "$LOOM_BIN" ]]; then
  echo "loom binary not found: $LOOM_BIN" >&2
  exit 1
fi

json_field() {
  local body="$1"
  local expr="$2"
  printf '%s' "$body" | jq -r "$expr"
}

assert_envelope() {
  local body="$1"
  local label="$2"
  local expected_ok="$3"
  local ok request_id version
  ok="$(json_field "$body" '.ok')"
  request_id="$(json_field "$body" '.request_id')"
  version="$(json_field "$body" '.version')"
  if [[ "$ok" != "$expected_ok" ]]; then
    echo "FAILED [$label]: expected ok=$expected_ok got ok=$ok: $body" >&2
    exit 1
  fi
  if [[ "$request_id" == "null" || -z "$request_id" ]]; then
    echo "FAILED [$label]: missing request_id: $body" >&2
    exit 1
  fi
  if [[ "$version" == "null" || -z "$version" ]]; then
    echo "FAILED [$label]: missing version: $body" >&2
    exit 1
  fi
  if [[ "$expected_ok" == "true" ]]; then
    if [[ "$(json_field "$body" '.error')" != "null" ]]; then
      echo "FAILED [$label]: successful envelope must keep error:null: $body" >&2
      exit 1
    fi
  else
    if [[ "$(json_field "$body" '.data | type')" != "object" || "$(json_field "$body" '.data | length')" != "0" ]]; then
      echo "FAILED [$label]: failed envelope must keep empty data object: $body" >&2
      exit 1
    fi
  fi
}

assert_ok() {
  local body="$1"
  local label="$2"
  local ok
  assert_envelope "$body" "$label" "true"
  ok="$(json_field "$body" '.ok')"
  if [[ "$ok" != "true" ]]; then
    echo "FAILED [$label]: $(printf '%s' "$body" | jq -c '.error')" >&2
    exit 1
  fi
}

run_json() {
  local repo="$1"
  shift
  "$LOOM_BIN" --json --root "$repo" "$@"
}

run_json_with_home() {
  local repo="$1"
  local home="$2"
  shift 2
  HOME="$home" "$LOOM_BIN" --json --root "$repo" "$@"
}

run_json_expect_fail() {
  local repo="$1"
  local expected_code="$2"
  shift 2
  local out rc code
  set +e
  out="$("$LOOM_BIN" --json --root "$repo" "$@" 2>/dev/null)"
  rc=$?
  set -e
  if [[ $rc -eq 0 ]]; then
    echo "FAILED [expected failure]: command unexpectedly succeeded: $*" >&2
    exit 1
  fi
  assert_envelope "$out" "expected failure $*" "false"
  code="$(json_field "$out" '.error.code')"
  if [[ "$code" != "$expected_code" ]]; then
    echo "FAILED [expected code $expected_code got $code]: $*" >&2
    echo "$out" >&2
    exit 1
  fi
  printf '%s' "$out"
}

scenario_a() {
  local root="$ROOT_BASE/a"
  local repo="$root/repo"
  local seed="$root/seed/demo-skill-a"
  local target_dir="$root/agent/.claude/skills"
  local workspace="$root/workspace-a"
  local add_json target_json bind_json proj_json cap_json status_json
  local target_id bind_id instance_id materialized_path marker
  marker="live edit from scenario A"

  mkdir -p "$seed" "$target_dir" "$workspace"
  cat >"$seed/SKILL.md" <<'EOF'
# demo-skill-a
seed line A
EOF

  add_json="$(run_json "$repo" skill add "$seed" --name demo-skill-a)"
  assert_ok "$add_json" "A skill add"

  target_json="$(run_json "$repo" target add --agent claude --path "$target_dir" --ownership managed)"
  assert_ok "$target_json" "A target add"
  target_id="$(json_field "$target_json" '.data.target.target_id')"

  bind_json="$(run_json "$repo" workspace binding add --agent claude --profile workspace-a --matcher-kind path-prefix --matcher-value "$workspace" --target "$target_id")"
  assert_ok "$bind_json" "A binding add"
  bind_id="$(json_field "$bind_json" '.data.binding.binding_id')"

  proj_json="$(run_json "$repo" skill project demo-skill-a --binding "$bind_id" --method symlink)"
  assert_ok "$proj_json" "A project"
  instance_id="$(json_field "$proj_json" '.data.projection.instance_id')"
  materialized_path="$(json_field "$proj_json" '.data.projection.materialized_path')"

  printf '\n%s\n' "$marker" >> "$materialized_path/SKILL.md"

  cap_json="$(run_json "$repo" skill commit demo-skill-a --from-projection --instance "$instance_id" --message "e2e capture A")"
  assert_ok "$cap_json" "A capture"
  grep -q "$marker" "$repo/skills/demo-skill-a/SKILL.md"

  status_json="$(run_json "$repo" workspace status)"
  assert_ok "$status_json" "A status"
  # Exercise the jq expression shown in the landing page against a real registry with one target.
  local landing_filter
  landing_filter="$(sed -nE "s/.*loom workspace status .*\\| jq( -e)? '([^']+)'.*/\\2/p" "$REPO_ROOT/panel/src/lib/cli_tabs.tsx")"
  if [[ -z "$landing_filter" || "$(json_field "$status_json" "$landing_filter")" != "1" ]]; then
    echo "FAILED [A landing workspace example]: expected one registered target" >&2
    exit 1
  fi

  printf 'A PASS target=%s binding=%s instance=%s\n' "$target_id" "$bind_id" "$instance_id"
}

scenario_b() {
  local root="$ROOT_BASE/b"
  local repo="$root/repo"
  local seed="$root/seed/demo-skill-b"
  local target_dir="$root/agent/.claude-work/skills"
  local workspace="$root/workspace-b"
  local target_json bind_json proj_json cap_json
  local target_id bind_id instance_id materialized_path marker
  marker="live edit from scenario B"

  mkdir -p "$seed" "$target_dir" "$workspace"
  cat >"$seed/SKILL.md" <<'EOF'
# demo-skill-b
seed line B
EOF

  assert_ok "$(run_json "$repo" skill add "$seed" --name demo-skill-b)" "B skill add"
  target_json="$(run_json "$repo" target add --agent claude --path "$target_dir" --ownership managed)"
  assert_ok "$target_json" "B target add"
  target_id="$(json_field "$target_json" '.data.target.target_id')"

  bind_json="$(run_json "$repo" workspace binding add --agent claude --profile workspace-b --matcher-kind path-prefix --matcher-value "$workspace" --target "$target_id")"
  assert_ok "$bind_json" "B binding add"
  bind_id="$(json_field "$bind_json" '.data.binding.binding_id')"

  proj_json="$(run_json "$repo" skill project demo-skill-b --binding "$bind_id" --method copy)"
  assert_ok "$proj_json" "B project"
  instance_id="$(json_field "$proj_json" '.data.projection.instance_id')"
  materialized_path="$(json_field "$proj_json" '.data.projection.materialized_path')"

  printf '\n%s\n' "$marker" >> "$materialized_path/SKILL.md"
  cap_json="$(run_json "$repo" skill commit demo-skill-b --from-projection --instance "$instance_id" --message "e2e capture B")"
  assert_ok "$cap_json" "B capture"
  grep -q "$marker" "$repo/skills/demo-skill-b/SKILL.md"

  assert_ok "$(run_json "$repo" target show "$target_id")" "B target show"
  assert_ok "$(run_json "$repo" workspace binding show "$bind_id")" "B binding show"

  printf 'B PASS target=%s binding=%s instance=%s\n' "$target_id" "$bind_id" "$instance_id"
}

scenario_c() {
  local root="$ROOT_BASE/c"
  local repo="$root/repo"
  local seed="$root/seed/demo-skill-c"
  local target_dir_1="$root/agent/.claude/skills"
  local target_dir_2="$root/agent/.claude-work/skills"
  local workspace="$root/workspace-c"
  local target_json_1 target_json_2 bind_json proj_json_1 proj_json_2
  local target_id_1 target_id_2 bind_id instance_id_2 materialized_path_2 marker
  marker="live edit from scenario C"

  mkdir -p "$seed" "$target_dir_1" "$target_dir_2" "$workspace"
  cat >"$seed/SKILL.md" <<'EOF'
# demo-skill-c
seed line C
EOF

  assert_ok "$(run_json "$repo" skill add "$seed" --name demo-skill-c)" "C skill add"
  target_json_1="$(run_json "$repo" target add --agent claude --path "$target_dir_1" --ownership managed)"
  assert_ok "$target_json_1" "C target add #1"
  target_id_1="$(json_field "$target_json_1" '.data.target.target_id')"

  target_json_2="$(run_json "$repo" target add --agent claude --path "$target_dir_2" --ownership managed)"
  assert_ok "$target_json_2" "C target add #2"
  target_id_2="$(json_field "$target_json_2" '.data.target.target_id')"

  bind_json="$(run_json "$repo" workspace binding add --agent claude --profile workspace-c --matcher-kind path-prefix --matcher-value "$workspace" --target "$target_id_1")"
  assert_ok "$bind_json" "C binding add"
  bind_id="$(json_field "$bind_json" '.data.binding.binding_id')"

  proj_json_1="$(run_json "$repo" skill project demo-skill-c --binding "$bind_id" --method symlink)"
  assert_ok "$proj_json_1" "C project default target"
  proj_json_2="$(run_json "$repo" skill project demo-skill-c --binding "$bind_id" --target "$target_id_2" --method copy)"
  assert_ok "$proj_json_2" "C project explicit target"
  instance_id_2="$(json_field "$proj_json_2" '.data.projection.instance_id')"
  materialized_path_2="$(json_field "$proj_json_2" '.data.projection.materialized_path')"

  printf '\n%s\n' "$marker" >> "$materialized_path_2/SKILL.md"
  assert_ok "$(run_json "$repo" skill commit demo-skill-c --from-projection --instance "$instance_id_2" --message "e2e capture C")" "C capture"
  grep -q "$marker" "$repo/skills/demo-skill-c/SKILL.md"

  assert_ok "$(run_json "$repo" target show "$target_id_1")" "C target show #1"
  assert_ok "$(run_json "$repo" target show "$target_id_2")" "C target show #2"

  printf 'C PASS target1=%s target2=%s binding=%s instance2=%s\n' "$target_id_1" "$target_id_2" "$bind_id" "$instance_id_2"
}

scenario_d() {
  local root="$ROOT_BASE/d"
  local repo="$root/repo"
  local seed="$root/seed/demo-skill-d"
  local target_dir="$root/agent/.codex/skills"
  local workspace="$root/workspace-d"
  local target_json bind_json proj_json
  local target_id bind_id instance_id materialized_path marker
  local fail_bind_json fail_remove_json
  marker="live edit from scenario D"

  mkdir -p "$seed" "$target_dir" "$workspace"
  cat >"$seed/SKILL.md" <<'EOF'
# demo-skill-d
seed line D
EOF

  assert_ok "$(run_json "$repo" skill add "$seed" --name demo-skill-d)" "D skill add"
  target_json="$(run_json "$repo" target add --agent codex --path "$target_dir" --ownership managed)"
  assert_ok "$target_json" "D target add"
  target_id="$(json_field "$target_json" '.data.target.target_id')"

  bind_json="$(run_json "$repo" workspace binding add --agent codex --profile workspace-d --matcher-kind path-prefix --matcher-value "$workspace" --target "$target_id")"
  assert_ok "$bind_json" "D binding add"
  bind_id="$(json_field "$bind_json" '.data.binding.binding_id')"

  proj_json="$(run_json "$repo" skill project demo-skill-d --binding "$bind_id" --method symlink)"
  assert_ok "$proj_json" "D project"
  instance_id="$(json_field "$proj_json" '.data.projection.instance_id')"
  materialized_path="$(json_field "$proj_json" '.data.projection.materialized_path')"

  printf '\n%s\n' "$marker" >> "$materialized_path/SKILL.md"
  assert_ok "$(run_json "$repo" skill commit demo-skill-d --from-projection --instance "$instance_id" --message "e2e capture D")" "D capture"
  grep -q "$marker" "$repo/skills/demo-skill-d/SKILL.md"

  fail_bind_json="$(run_json_expect_fail "$repo" TARGET_NOT_FOUND workspace binding add --agent codex --profile bad --matcher-kind path-prefix --matcher-value "$workspace/bad" --target missing-target-id)"
  fail_remove_json="$(run_json_expect_fail "$repo" DEPENDENCY_CONFLICT target remove "$target_id")"
  fail_parse_json="$(run_json_expect_fail "$repo" ARG_INVALID target add --agent bad-agent --path "$target_dir")"
  [[ "$(json_field "$fail_bind_json" '.error.code')" == "TARGET_NOT_FOUND" ]]
  [[ "$(json_field "$fail_remove_json" '.error.code')" == "DEPENDENCY_CONFLICT" ]]
  [[ "$(json_field "$fail_parse_json" '.cmd')" == "cli.parse" ]]

  printf 'D PASS target=%s binding=%s instance=%s\n' "$target_id" "$bind_id" "$instance_id"
}

scenario_e() {
  local root="$ROOT_BASE/e"
  local repo="$root/repo"
  local home="$root/home"
  local seed="$root/seed/demo-skill-e"
  local claude_dir="$home/.claude/skills"
  local codex_dir="$home/.agents/skills"
  local use_json target_count binding_count

  mkdir -p "$seed" "$claude_dir" "$codex_dir"
  cat >"$seed/SKILL.md" <<'EOF'
# demo-skill-e
seed line E
EOF

  assert_ok "$(run_json_with_home "$repo" "$home" skill add "$seed" --name demo-skill-e)" "E skill add"
  use_json="$(run_json_with_home "$repo" "$home" use demo-skill-e --agents claude,codex --scope user --adopt --apply)"
  assert_ok "$use_json" "E use user scope claude+codex"

  [[ -f "$claude_dir/demo-skill-e/SKILL.md" ]]
  [[ -f "$codex_dir/demo-skill-e/SKILL.md" ]]
  target_count="$(json_field "$(run_json "$repo" target list)" '.data.count')"
  binding_count="$(json_field "$(run_json "$repo" workspace binding list)" '.data.count')"
  if [[ "$target_count" != "2" || "$binding_count" != "2" ]]; then
    echo "FAILED [E counts]: expected two managed targets and two bindings" >&2
    exit 1
  fi

  printf 'E PASS claude=%s codex=%s\n' "$claude_dir" "$codex_dir"
}

scenario_f() {
  local root="$ROOT_BASE/f"
  local repo="$root/repo"
  local seed="$root/seed/demo-skill-f"
  local target_dir="$root/agent/.claude/skills"
  local workspace="$root/workspace-f"
  local target_json bind_json proj_json plan_json interrupted_json retry_json
  local target_id bind_id materialized_path plan_id plan_digest interrupted_head final_head
  local rc journal marker convergence_id
  marker="convergence retry from scenario F"

  mkdir -p "$seed" "$target_dir" "$workspace"
  cat >"$seed/SKILL.md" <<'EOF'
---
name: demo-skill-f
description: Use when exercising retained convergence retry end to end.
---
# Demo skill F
seed line F
EOF
  printf 'initial details F\n' >"$seed/details.txt"

  mkdir -p "$repo/skills/demo-skill-f"
  cp "$seed/SKILL.md" "$seed/details.txt" "$repo/skills/demo-skill-f/"
  assert_ok "$(run_json "$repo" skill commit demo-skill-f --from-source)" "F canonical source seed"
  target_json="$(run_json "$repo" target add --agent claude --path "$target_dir" --ownership managed)"
  assert_ok "$target_json" "F target add"
  target_id="$(json_field "$target_json" '.data.target.target_id')"
  bind_json="$(run_json "$repo" workspace binding add --agent claude --profile default --matcher-kind exact-path --matcher-value "$workspace" --target "$target_id")"
  assert_ok "$bind_json" "F binding add"
  bind_id="$(json_field "$bind_json" '.data.binding.binding_id')"
  proj_json="$(run_json "$repo" skill project demo-skill-f --binding "$bind_id" --method copy)"
  assert_ok "$proj_json" "F project"
  materialized_path="$(json_field "$proj_json" '.data.projection.materialized_path')"

  printf '\n%s\n' "$marker" >>"$repo/skills/demo-skill-f/details.txt"
  plan_json="$(run_json "$repo" plan converge demo-skill-f --agent claude --workspace "$workspace")"
  assert_ok "$plan_json" "F convergence plan"
  plan_id="$(json_field "$plan_json" '.data.plan_id')"
  plan_digest="$(json_field "$plan_json" '.data.plan_digest')"

  set +e
  interrupted_json="$(LOOM_FAULT_INJECT=convergence_interrupt_after_source_commit "$LOOM_BIN" --json --root "$repo" apply "$plan_id" --plan-digest "$plan_digest" --idempotency-key e2e-f-retained 2>/dev/null)"
  rc=$?
  set -e
  if [[ $rc -eq 0 ]]; then
    echo "FAILED [F interruption]: apply unexpectedly succeeded" >&2
    exit 1
  fi
  assert_envelope "$interrupted_json" "F interrupted apply" "false"
  [[ "$(json_field "$interrupted_json" '.error.code')" != "null" ]]
  interrupted_head="$(git -C "$repo" rev-parse HEAD)"
  journal="$repo/state/transactions/convergence-demo-skill-f.json"
  [[ "$(jq -r '.phase' "$journal")" == "source_committed" ]]

  retry_json="$(run_json "$repo" apply "$plan_id" --plan-digest "$plan_digest" --idempotency-key e2e-f-retained)"
  assert_ok "$retry_json" "F retained-journal retry"
  [[ "$(json_field "$retry_json" '.data.complete')" == "true" ]]
  [[ "$(json_field "$retry_json" '.data.outcome')" == "complete" ]]
  convergence_id="$(json_field "$retry_json" '.data.convergence_id')"
  [[ "$convergence_id" != "null" && -n "$convergence_id" ]]
  final_head="$(git -C "$repo" rev-parse HEAD)"
  [[ "$interrupted_head" == "$(json_field "$retry_json" '.data.applied.source_commit')" ]]
  [[ "$final_head" == "$(json_field "$retry_json" '.data.applied.registry_commit')" ]]
  git -C "$repo" merge-base --is-ancestor "$interrupted_head" "$final_head"
  [[ "$(git -C "$repo" rev-list --count --grep='skill(demo-skill-f): converge source' HEAD)" == "1" ]]
  grep -q "$marker" "$materialized_path/details.txt"
  [[ "$(jq -r '.phase' "$journal")" == "committed_artifacts_retained" ]]

  printf 'F PASS plan=%s convergence=%s retained_retry=true\n' "$plan_id" "$convergence_id"
}

mkdir -p "$ROOT_BASE"
echo "Running Loom agent E2E in: $ROOT_BASE"

scenario_a
scenario_b
scenario_c
scenario_d
scenario_e
scenario_f

echo "ALL PASS"
echo "Artifacts: $ROOT_BASE"
