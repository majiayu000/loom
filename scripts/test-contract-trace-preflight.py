"""Offline shell preflight coverage. Cargo is a fixture producer and consumer here."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


RUNNER = Path(__file__).resolve().with_name("test-with-contract-trace.sh")
ROW = b'{"emitter_id":"skill.test","fixture_id":"fixture.test","payload_type":"shape","payload":[{"reason":"inspect projection","cmd":"loom status"}]}\n'
CARGO = """#!/usr/bin/env bash
set -eu
case "$1" in
  nextest) cat "$FIXTURE" > "$LOOM_TEST_NEXT_ACTION_TRACE" ;;
  test) cmp "$FIXTURE" "$LOOM_CONTRACT_TRACE_INPUT" && echo "$LOOM_CONTRACT_TRACE_EXPECTED_EMITTERS" ;;
  *) exit 2 ;;
esac
"""


class TracePreflight(unittest.TestCase):
    def run_trace(self, data, *, bounded=False):
        def limit_memory():
            import resource

            resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
            cap = 64 * 1024 * 1024
            resource.setrlimit(resource.RLIMIT_AS, (cap, cap))

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture = root / "rows.jsonl"
            fixture.write_bytes(data)
            cargo = root / "cargo"
            cargo.write_text(CARGO)
            cargo.chmod(0o755)
            env = {**os.environ, "TMPDIR": directory, "FIXTURE": str(fixture),
                   "PATH": directory + os.pathsep + os.environ["PATH"]}
            return subprocess.run(["bash", str(RUNNER)], cwd=root, env=env,
                                  capture_output=True, timeout=60,
                                  preexec_fn=limit_memory if bounded else None)

    def test_valid_inputs_reach_the_semantic_checker(self):
        for data in (ROW, ROW * 2):
            with self.subTest(rows=data.count(b"\n")):
                result = self.run_trace(data)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.strip(), b"59")

    def test_empty_malformed_and_incomplete_inputs_stop_before_handoff(self):
        for row in (b"", b"not-json", b"{}", b"[]", b"null",
                    ROW.replace(b'"fixture.test"', b"17"),
                    ROW.replace(b'"skill.test"', b"false"),
                    ROW.replace(b'"shape"', b"null"),
                    ROW.replace(b'"payload":', b'"other":')):
            # The malformed row may also follow a valid prefix.
            for prefix in ((b"", ROW) if row else (b"",)):
                with self.subTest(row=row, prefix=bool(prefix)):
                    result = self.run_trace(prefix + row)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(result.stdout, b"")

    @unittest.skipUnless(sys.platform.startswith("linux"), "RLIMIT_AS bound calibrated on Linux")
    def test_large_valid_trace_with_bounded_memory(self):
        result = self.run_trace(ROW * 120_000, bounded=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), b"59")


if __name__ == "__main__":
    unittest.main()
