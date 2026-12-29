#!/usr/bin/env python3
"""Check the walkthrough's copyable panel command without running or installing Loom."""

import os
from pathlib import Path
import subprocess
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


if __name__ == "__main__":
    unittest.main()
