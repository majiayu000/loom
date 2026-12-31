"""Exercise the Chinese guide's ID handoffs without touching a registry."""
import os
from pathlib import Path
import re
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / "docs/LOOM_COMPLETE_GUIDE_ZH.md"
MOCK = r"""
mkdir() { :; }
flag() {
    local key="$1"
    shift
    while (( $# )); do
        if [[ "$1" == "$key" ]]; then printf '%s' "$2"; return; fi
        shift
    done
}
loom() {
    case "$4 $5" in
        'target add')
            path=$(flag --path "$@")
            case "$path" in
                */claude/skills) id="target_claude_claude_skills${SUFFIX}"; kind=default ;;
                */claude-work/skills) id="target_claude_claude_work_skills${SUFFIX}"; kind=work ;;
                */codex/skills) id=target_codex_codex_skills; kind=codex ;;
                *) return 90 ;;
            esac
            printf 'target:%s\n' "$kind" >&2
            if [[ "$FAIL" == "$kind" ]]; then
                printf '{"ok":false,"data":{"target":{"target_id":"stale-id"}}}\n'; return 19
            fi
            printf '{"ok":true,"data":{"target":{"target_id":"%s"}}}\n' "$id"
            ;;
        'workspace binding')
            target=$(flag --target "$@")
            printf 'binding:%s\n' "$target" >&2
            if [[ "$FAIL" == binding ]]; then
                printf '{"ok":true,"data":{"binding":{}}}\n'; return 0
            fi
            printf '{"ok":true,"data":{"binding":{"binding_id":"bind_claude_project_a%s"}}}\n' "$SUFFIX"
            ;;
        'skill project')
            binding=$(flag --binding "$@")
            target=$(flag --target "$@")
            method=$(flag --method "$@")
            printf 'project:%s:%s:%s\n' "$binding" "${target:-default}" "$method" >&2
            printf '{"ok":true,"data":{"projection":{"instance_id":"returned-%s-instance"}}}\n' "$method"
            ;;
        'skill commit')
            instance=$(flag --instance "$@")
            printf 'commit:%s\n' "$instance" >&2
            ;;
        *) printf 'unexpected mock command\n' >&2; return 90 ;;
    esac
}
"""


class GuideIdHandoffTest(unittest.TestCase):
    def invoke(self, suffix="", use_work="0", fail=""):
        text = DOC.read_text(encoding="utf-8")
        blocks = re.findall(r"(?ms)^```bash\n(.*?)^```$", text)
        [targets] = [block for block in blocks if " target add " in block]
        [binding] = [block for block in blocks if " workspace binding add " in block]
        [projection] = [block for block in blocks if " skill project " in block]
        # Commit is a separate operator action, after editing. Exclude the
        # old placeholder command from the projection example.
        projection = "\n".join(line for line in projection.splitlines()
                               if " skill commit " not in line) + "\n"
        commit = re.search(r"`(loom --json [^`]+ skill commit [^`]+)`", text)
        script = MOCK + targets + binding + projection
        if commit is not None:
            script += commit.group(1) + "\n"
        env = {"PATH": os.defpath, "HOME": "/synthetic/home",
               "SUFFIX": suffix, "USE_WORK_TARGET": use_work, "FAIL": fail}
        proc = subprocess.run(["bash", "--noprofile", "--norc", "-c", script],
                              env=env, capture_output=True, text=True, timeout=5)
        return proc.returncode, proc.stderr.splitlines()

    def test_uses_returned_ids_and_selects_one_projection(self):
        for suffix in ("", "_2", "_17"):
            for use_work in ("0", "1"):
                with self.subTest(suffix=suffix, use_work=use_work):
                    code, events = self.invoke(suffix, use_work)
                    method = "copy" if use_work == "1" else "symlink"
                    target = "target_claude_claude_work_skills" + suffix if use_work == "1" else "default"
                    self.assertEqual(code, 0)
                    self.assertEqual(events, [
                        "target:default", "target:work", "target:codex",
                        "binding:target_claude_claude_skills" + suffix,
                        f"project:bind_claude_project_a{suffix}:{target}:{method}",
                        f"commit:returned-{method}-instance",
                    ])

    def test_rejects_failed_target_and_missing_binding_receipts(self):
        for fail, expected in (
            ("default", ["target:default"]),
            ("work", ["target:default", "target:work"]),
            ("binding", ["target:default", "target:work", "target:codex",
                         "binding:target_claude_claude_skills_2"]),
        ):
            with self.subTest(fail=fail):
                code, events = self.invoke("_2", fail=fail)
                self.assertNotEqual(code, 0)
                self.assertEqual(events, expected)


if __name__ == "__main__":
    unittest.main()
