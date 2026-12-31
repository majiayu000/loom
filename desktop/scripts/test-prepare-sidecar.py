"""Offline staging regressions; run with python3 desktop/scripts/test-prepare-sidecar.py."""
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("prepare-sidecar.sh")


class PrepareSidecarTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "repo with spaces"
        self.script = self.root / "desktop/scripts/prepare-sidecar.sh"
        self.script.parent.mkdir(parents=True)
        shutil.copyfile(SCRIPT, self.script)
        self.tools = self.root / "fake-bin"
        self.tools.mkdir()
        self.tool("cargo", 'exit "${CARGO_STATUS:-0}"')
        self.env = {"PATH": f"{self.tools}:{os.defpath}"}

    def tool(self, name, commands):
        path = self.tools / name
        path.write_text("#!/bin/sh\n" + commands + "\n")
        path.chmod(0o755)

    def paths(self, target):
        suffix = ".exe" if "windows" in target else ""
        src = self.root / "target" / target / "release" / ("loom" + suffix)
        dst = self.root / "desktop/binaries" / ("loom-" + target + suffix)
        src.parent.mkdir(parents=True, exist_ok=True)
        dst.parent.mkdir(parents=True, exist_ok=True)
        src.write_bytes(b"new sidecar")
        src.chmod(0o750)
        return src, dst

    def prepare(self, *targets):
        return subprocess.run(["sh", str(self.script), *targets], env=self.env,
                              capture_output=True)

    def test_refresh_preserves_built_mode_not_previous_destination_mode(self):
        for target in ("aarch64-apple-darwin", "x86_64-pc-windows-msvc"):
            with self.subTest(target=target):
                src, dst = self.paths(target)
                dst.write_bytes(b"old")
                dst.chmod(0o640)
                result = self.prepare(target)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(dst.read_bytes(), src.read_bytes())
                self.assertEqual(stat.S_IMODE(dst.stat().st_mode), 0o750)

    def test_partial_copy_preserves_previous_sidecar(self):
        target = "aarch64-apple-darwin"
        _, dst = self.paths(target)
        dst.write_bytes(b"last good")
        self.tool("cp", 'for last do :; done; printf partial > "$last"; exit 1')
        self.assertNotEqual(self.prepare(target).returncode, 0)
        self.assertEqual(dst.read_bytes(), b"last good")
        self.assertEqual(list(dst.parent.iterdir()), [dst])

    def test_directory_collision_does_not_claim_success_or_copy_inside(self):
        target = "aarch64-apple-darwin"
        _, dst = self.paths(target)
        dst.mkdir()
        self.assertNotEqual(self.prepare(target).returncode, 0)
        self.assertEqual(list(dst.iterdir()), [])

    def test_fresh_stage_from_detected_host_and_failed_rebuild(self):
        target = "aarch64-apple-darwin"
        src, dst = self.paths(target)
        self.tool("rustc", f"echo 'host: {target}'")
        result = self.prepare()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(dst.read_bytes(), src.read_bytes())
        src.write_bytes(b"unbuilt")
        self.env["CARGO_STATUS"] = "1"
        self.assertNotEqual(self.prepare(target).returncode, 0)
        self.assertEqual(dst.read_bytes(), b"new sidecar")


if __name__ == "__main__":
    unittest.main()
