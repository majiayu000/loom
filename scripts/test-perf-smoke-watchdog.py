#!/usr/bin/env python3
"""Exercise the actual performance gate with synthetic CLI results."""
import contextlib
import io
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch


class ProbeDeadline(unittest.TestCase):
    def test_stalled_children_fail_in_each_latency_phase(self):
        script = Path(__file__).with_name("perf-smoke.sh").read_text(encoding="utf-8")
        marker = 'python3 - "$bin" <<\'PY\'\n'
        # The second Python block is the cross-platform latency and payload gate.
        program = script.rsplit(marker, 1)[1].split("\nPY\n", 1)[0]
        for phase, occurrence in (("version", 1), ("version", 2), ("help", 1),
                                  ("fixture", 1), ("status", 1), ("inspect", 1), ("inspect", 2)):
            with self.subTest(phase=phase, occurrence=occurrence):
                calls = 0

                def child(args, **options):
                    nonlocal calls
                    actual = ("fixture" if options.get("capture_output") else
                              "version" if "--version" in args else "help" if "--help" in args else
                              "status" if "status" in args else "inspect")
                    if actual == phase:
                        calls += 1
                    if actual == phase and calls == occurrence:
                        self.assertEqual(options.get("timeout"), 30, "unbounded CLI child")
                        raise subprocess.TimeoutExpired(args, options["timeout"])
                    return subprocess.CompletedProcess(args, 0, stdout=(
                        '{"data":{"convergence":{"projections":{"state":"converged"},'
                        '"visibility":{"state":"visible"}}}}'
                    ))

                with patch.object(sys, "argv", ["-", "synthetic-loom"]), \
                     patch.object(subprocess, "run", side_effect=child), \
                     contextlib.redirect_stdout(io.StringIO()):
                    with self.assertRaisesRegex(SystemExit, "did not finish within 30s"):
                        exec(compile(program, "perf-smoke.sh:latency", "exec"), {})
                self.assertEqual(calls, occurrence)


if __name__ == "__main__":
    unittest.main()
