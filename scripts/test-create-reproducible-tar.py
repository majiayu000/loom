#!/usr/bin/env python3
"""Regression checks for deterministic release archives."""

from __future__ import annotations

import hashlib
import os
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).with_name("create-reproducible-tar.py")


class ReproducibleTarTest(unittest.TestCase):
    def assert_rejects_output(self, source: Path, output: Path) -> None:
        result = subprocess.run(
            [sys.executable, str(SCRIPT), "--source", str(source), "--output", str(output), "--mtime", "0"],
            capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("output must be outside the source directory", result.stderr)

    def test_nested_output_is_rejected_before_creating_directories(self) -> None:
        with tempfile.TemporaryDirectory(prefix="loom-repro-tar-") as tmp:
            source = Path(tmp) / "bundle"
            source.mkdir()
            output = source / "artifacts" / "bundle.tar.gz"
            self.assert_rejects_output(source, output)
            self.assertFalse(output.parent.exists())

    def test_existing_output_in_source_is_preserved(self) -> None:
        with tempfile.TemporaryDirectory(prefix="loom-repro-tar-") as tmp:
            source = Path(tmp) / "bundle"
            source.mkdir()
            output = source / "bundle.tar.gz"
            output.write_bytes(b"previous output")
            self.assert_rejects_output(source, output)
            self.assertEqual(output.read_bytes(), b"previous output")

    def test_output_through_alias_to_source_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory(prefix="loom-repro-tar-") as tmp:
            source = Path(tmp) / "bundle"
            source.mkdir()
            alias = Path(tmp) / "alias"
            alias.symlink_to(source, target_is_directory=True)
            self.assert_rejects_output(source, alias / "bundle.tar.gz")
            self.assertFalse((source / "bundle.tar.gz").exists())

    def test_invalid_mtime_leaves_output_untouched(self) -> None:
        with tempfile.TemporaryDirectory(prefix="loom-repro-tar-") as tmp:
            root = Path(tmp)
            source = root / "bundle"
            source.mkdir()
            existing = root / "previous.tar.gz"
            existing.write_bytes(b"previous archive")
            new = root / "new" / "bundle.tar.gz"
            for mtime in (-1, 0x100000000, 1735689600000):
                for output in (existing, new):
                    with self.subTest(mtime=mtime, output=output):
                        result = subprocess.run(
                            [sys.executable, str(SCRIPT), "--source", str(source), "--output", str(output), "--mtime", str(mtime)],
                            capture_output=True, text=True,
                        )
                        self.assertEqual(result.returncode, 2, result.stderr)
                        self.assertIn("mtime", result.stderr)
                        self.assertNotIn("Traceback", result.stderr)
                        self.assertEqual(existing.read_bytes(), b"previous archive")
                        self.assertFalse(new.parent.exists())

    def test_gzip_mtime_boundaries_round_trip(self) -> None:
        with tempfile.TemporaryDirectory(prefix="loom-repro-tar-") as tmp:
            root = Path(tmp)
            source = root / "bundle"
            source.mkdir()
            output = root / "bundle.tar.gz"
            for mtime in (0, 0xFFFFFFFF):
                with self.subTest(mtime=mtime):
                    subprocess.run(
                        [sys.executable, str(SCRIPT), "--source", str(source), "--output", str(output), "--mtime", str(mtime)],
                        check=True,
                    )
                    self.assertEqual(int.from_bytes(output.read_bytes()[4:8], "little"), mtime)
                    with tarfile.open(output, "r:gz") as archive:
                        self.assertEqual(archive.getmember("bundle").mtime, mtime)

    @unittest.skipUnless(sys.platform.startswith("linux"), "requires Linux byte filenames")
    def test_raw_byte_name_round_trips_deterministically(self) -> None:
        with tempfile.TemporaryDirectory(prefix="loom-repro-tar-") as tmp:
            root = Path(tmp)
            source = root / "bundle"
            source.mkdir()
            raw_name = os.fsdecode(b"asset-\xff")
            (source / raw_name).write_bytes(b"raw")
            (source / "asset-z").write_bytes(b"ordinary")

            archives = [root / "one.tar.gz", root / "two.tar.gz"]
            for output in archives:
                subprocess.run(
                    [sys.executable, str(SCRIPT), "--source", str(source), "--output", str(output), "--mtime", "0"],
                    check=True,
                )
                with tarfile.open(output, "r:gz") as archive:
                    names = [os.fsencode(name) for name in archive.getnames()]
                    self.assertEqual(names, [b"bundle", b"bundle/asset-z", b"bundle/asset-\xff"])
                    with archive.extractfile(f"bundle/{raw_name}") as stream:
                        self.assertEqual(stream.read(), b"raw")
            self.assertEqual(archives[0].read_bytes(), archives[1].read_bytes())

    def test_archives_are_identical_and_metadata_is_normalized(self) -> None:
        with tempfile.TemporaryDirectory(prefix="loom-repro-tar-") as tmp:
            root = Path(tmp)
            source = root / "bundle"
            source.mkdir()
            regular = source / "README.md"
            regular.write_text("stable payload\n", encoding="utf-8")
            executable = source / "loom"
            executable.write_text("#!/bin/sh\n", encoding="utf-8")
            executable.chmod(0o700)

            archives = [root / "first.tar.gz", root / "second.tar.gz"]
            for archive in archives:
                subprocess.run(
                    [sys.executable, str(SCRIPT), "--source", str(source), "--output", str(archive), "--mtime", "123456789"],
                    check=True,
                )

            digests = [hashlib.sha256(path.read_bytes()).digest() for path in archives]
            self.assertEqual(digests[0], digests[1])

            with tarfile.open(archives[0], "r:gz") as archive:
                members = {member.name: member for member in archive.getmembers()}
            self.assertEqual(list(members), ["bundle", "bundle/README.md", "bundle/loom"])
            for member in members.values():
                self.assertEqual((member.uid, member.gid, member.uname, member.gname, member.mtime), (0, 0, "", "", 123456789))
            self.assertEqual(members["bundle/README.md"].mode, 0o644)
            self.assertEqual(members["bundle/loom"].mode, 0o755)


if __name__ == "__main__":
    unittest.main()
