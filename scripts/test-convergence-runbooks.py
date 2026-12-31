"""Exercise the documented Bash workflows using synthetic receipts, never a real registry."""
import json
import os
from pathlib import Path
import re
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[1]
DOCS = ("docs/AGENT_USAGE.md", "docs/SINGLE_SKILL_LIFECYCLE.md")
MOCK = r"""
loom() {
    case "$4 ${5-}" in
        'workspace init') phase=init ;;
        'skill author'|'skill monitor-observed'|'skill lint') phase=prepare ;;
        'plan converge') phase=plan ;;
        apply\ *) phase=apply ;;
        'workspace status'|'skill visibility') phase=followup ;;
        *) printf 'unhandled command: %s\n' "$*" >&2; return 90 ;;
    esac
    printf 'call:%s\n' "$phase" >&2
    if [[ "$phase" == plan ]]; then printf '%s\n' "$RECEIPT"; fi
    if [[ "$phase" == "$FAIL" ]]; then return 19; fi
    if [[ "$phase" == apply ]]; then
        [[ "$5" == plan1 && "$6" == --plan-digest && "$7" == digest1 &&
           "$8" == --idempotency-key && "$9" == stable-key ]] || return 20
    fi
    return 0
}
"""


class RunbookTest(unittest.TestCase):
    def test_examples_stop_at_first_failure(self):
        data = dict(plan_id="plan1", plan_digest="digest1", execution_enabled=True,
                    safe_to_apply=True, requires_digest_confirmation=True)
        good = json.dumps({"ok": True, "data": data})
        def altered(**changes):
            return json.dumps({"ok": True, "data": {**data, **changes}})
        cases = (
            # name, receipt, failing command, supplied key, expected last call
            ("ready", good, "", "stable-key", "followup"),
            ("init failed", good, "init", "stable-key", "init"),
            ("prepare failed", good, "prepare", "stable-key", "prepare"),
            ("plan exited nonzero", good, "plan", "stable-key", "plan"),
            ("disabled plan", altered(execution_enabled=False), "", "stable-key", "plan"),
            ("unsafe plan", altered(safe_to_apply=False), "", "stable-key", "plan"),
            ("missing digest", altered(plan_digest=""), "", "stable-key", "plan"),
            ("malformed receipt", "{", "", "stable-key", "plan"),
            ("apply failed", good, "apply", "stable-key", "apply"),
            ("missing key", good, "", None, None),
            ("empty key", good, "", "", None),
        )
        for doc in DOCS:
            blocks = re.findall(r"(?ms)^```bash\n(.*?)^```$", (ROOT / doc).read_text(encoding="utf-8"))
            [script] = [b for b in blocks if "PLAN_JSON=$(" in b]
            for name, receipt, fail, key, last in cases:
                with self.subTest(doc=doc, case=name):
                    env = {"PATH": os.defpath, "HOME": "/synthetic-home", "ROOT": "/fixture",
                           "SKILL": "fixflow", "RECEIPT": receipt, "FAIL": fail}
                    if key is not None:
                        env["REQUEST_ID"] = key
                    proc = subprocess.run(["bash", "--noprofile", "--norc", "-c", MOCK + script],
                                          env=env, capture_output=True, text=True, timeout=5)
                    calls = re.findall(r"^call:(\w+)$", proc.stderr, re.M)
                    self.assertEqual(calls[-1:], [last] if last else [])
                    self.assertEqual(proc.returncode == 0, name == "ready")
                    self.assertEqual(calls.count("apply"), int(name in ("ready", "apply failed")))


if __name__ == "__main__":
    unittest.main()
