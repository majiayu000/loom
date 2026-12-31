#!/usr/bin/env python3
"""Offline CLI regression for Loom's README release gate."""

from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import patch


readiness = runpy.run_path(str(Path(__file__).with_name("distribution-readiness.py")))
command = f"curl -fsSL {readiness['INSTALLER_URL']} | sh"


class InstallerReadme(unittest.TestCase):
    def check_cli(self, readme, expected):
        names = ["SHA256SUMS", *(
            f"skillloom-1.2.3-{target}.tar.gz" for target in readiness["SUPPORTED_TARGETS"]
        )]
        release = json.dumps({"tag_name": "v1.2.3", "draft": False, "assets": [
            {"name": name, "state": "uploaded", "size": 128} for name in names
        ]})
        files = {"README.md": readme, "release.json": release}
        stdout, stderr = StringIO(), StringIO()
        with patch.object(sys, "argv", ["readiness", "--tag", "v1.2.3", "--release-json", "release.json"]), \
             patch.object(Path, "read_text", lambda path, **_: files[str(path)]), \
             redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(readiness["main"](), expected)
        self.assertEqual("distribution ready:" in stdout.getvalue(), expected == 0)
        self.assertEqual("one-command installer" in stderr.getvalue(), expected != 0)

    def test_copyable_default_install(self):
        for readme in (command, f"```sh\n{command}\n```", f"  $ {command}  # install\r\n",
                       f"Run `{command}` to install."):
            with self.subTest(readme=readme):
                self.check_cli(readme, 0)

    def test_non_installing_examples(self):
        for readme in (command + "a256sum", command + "asum -a 256", command + " -n",
                       command + " -s -- --help", "# " + command, f"echo '{command}'",
                       f"<!--\n{command}\n-->", f"<!-- Run `{command}`."):
            with self.subTest(readme=readme):
                self.check_cli(readme, 1)


if __name__ == "__main__":
    unittest.main()
