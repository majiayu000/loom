#!/usr/bin/env python3
"""Check the walkthrough's copyable shell hints without running or installing Loom."""

import os
from pathlib import Path
import subprocess
import sys
import unittest


class DemoPanelHint(unittest.TestCase):
    def test_bash_preserves_executable_and_registry_arguments(self):
        demo = (Path(__file__).resolve().parent / "demo.sh").read_text(encoding="utf-8")
        _, marker, printer = demo.partition('step "Demo complete"\n')
        self.assertTrue(marker, "demo completion step is missing")
        for binary, root in [
            ("/tools/loom", "/reg"),
            ("/Example Checkout/loom", "/reg"),
            ("/tools/loom", "/example records"),
            ("/Example Checkout/loom", "/example records"),
            ("/Casey's Checkout/loom", "/Casey's Registry"),
            ("/实例 工具/loom", "/示例 项目"),
        ]:
            with self.subTest(binary=binary, root=root):
                hint = subprocess.check_output(
                    ["bash", "-c", printer], text=True,
                    env={**os.environ, "LOOM_BIN": binary, "ROOT": root},
                )
                line, = [line for line in hint.splitlines() if line.startswith("    ")]
                # Parse only the generated argument list; never launch the panel.
                argv = subprocess.check_output(
                    ["bash", "-c", 'set -- ' + line + '; printf "%s\\0" "$@"']
                )
                self.assertEqual(argv.split(b"\0")[:-1],
                                 [os.fsencode(s) for s in (binary, "--root", root, "panel")])

    def test_cleanup_advice_only_targets_generated_directories(self):
        script = Path(__file__).resolve().parent / "demo.sh"
        # Stop before any writes: even a failed demo prints its EXIT hint.
        setup = """
            jq() { return 0; }
            mkdir() { return 73; }
            mktemp() { printf '%s\\n' "$FIXTURE_ROOT"; }
            export -f jq mkdir mktemp
            exec bash "$@"
        """
        for root in ("/fixture/demo", "/fixture/Casey's $HOME/demo path"):
            for generated in (True, False):
                with self.subTest(root=root, generated=generated):
                    result = subprocess.run(
                        ["bash", "-c", setup, "demo-test", str(script),
                         *([] if generated else [root])],
                        env={**os.environ, "LOOM_BIN": sys.executable, "FIXTURE_ROOT": root},
                        capture_output=True, text=True,
                    )
                    self.assertEqual(result.returncode, 73, result.stderr)
                    hints = [line.strip().removeprefix("Remove with: ")
                             for line in result.stdout.splitlines()
                             if line.strip().startswith("Remove with: ")]
                    if not generated:
                        self.assertEqual(hints, [])
                        continue
                    self.assertEqual(len(hints), 1)
                    # Parse the displayed command as arguments; never execute it.
                    argv = subprocess.check_output(
                        ["bash", "-c", 'set -- ' + hints[0] + '; printf "%s\\0" "$@"']
                    )
                    self.assertEqual(argv.rstrip(b"\0").split(b"\0"), [
                        b"rm", b"-rf", b"--", os.fsencode(root),
                    ])


if __name__ == "__main__":
    unittest.main()
