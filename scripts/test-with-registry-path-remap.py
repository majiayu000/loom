"""Check the release flag wrapper without building or invoking Cargo."""
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/with-registry-path-remap.sh"
SEPARATOR = "\x1f"
CARGO_HOME = "/synthetic/cargo home"
REMAP = f"--remap-path-prefix={CARGO_HOME}/registry/src=/cargo"
PROBE = 'import json,os; print(json.dumps(os.environ["CARGO_ENCODED_RUSTFLAGS"].split("\\x1f")))'


@unittest.skipUnless(platform.system() == "Linux" and platform.machine() == "x86_64",
                     "the wrapper remaps only on Linux x86_64")
class RegistryPathRemapTest(unittest.TestCase):
    def invoke(self, **settings):
        env = {"PATH": os.environ.get("PATH", os.defpath), "HOME": "/synthetic/home",
               "CARGO_HOME": CARGO_HOME, **settings}
        return subprocess.run(["bash", str(SCRIPT), sys.executable, "-c", PROBE],
                              env=env, capture_output=True, text=True, timeout=10)

    def test_plain_rustflags_preserve_cargo_token_boundaries(self):
        cases = (
            ("", []),
            ("  -Copt-level=2   -Cdebuginfo=1 ", ["-Copt-level=2", "-Cdebuginfo=1"]),
            ("\t-Copt-level=2\r \n-Cdebuginfo=1\t", ["-Copt-level=2", "-Cdebuginfo=1"]),
            ("-Clink-arg=/tmp/build\tcache/lib.o -Cdebuginfo=1",
             ["-Clink-arg=/tmp/build\tcache/lib.o", "-Cdebuginfo=1"]),
            ("-Clink-arg=/tmp/build\ncache/lib.o", ["-Clink-arg=/tmp/build\ncache/lib.o"]),
            ("\u00a0-Copt-level=2\u2003 \u0085-Cdebuginfo=1\u202f",
             ["-Copt-level=2", "-Cdebuginfo=1"]),
            ("\t\n\r\u3000", []),
            ('--cfg=feature="a\\tb" -Cdebuginfo=1', ['--cfg=feature="a\\tb"', "-Cdebuginfo=1"]),
        )
        for flags, expected in cases:
            with self.subTest(flags=flags):
                result = self.invoke(RUSTFLAGS=flags)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(json.loads(result.stdout), expected + [REMAP])

    def test_encoded_flags_take_precedence_and_are_preserved(self):
        for encoded in ("", "-Clink-arg=/tmp/cache dir/lib.o\x1f-Cdebuginfo=2", "one\x1f"):
            with self.subTest(encoded=encoded):
                result = self.invoke(RUSTFLAGS="ignored", CARGO_ENCODED_RUSTFLAGS=encoded)
                self.assertEqual(result.returncode, 0, result.stderr)
                expected = encoded.split(SEPARATOR) if encoded else []
                self.assertEqual(json.loads(result.stdout), expected + [REMAP])

    def test_missing_flags_only_add_remap(self):
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), [REMAP])

    def test_separator_in_plain_rustflags_is_rejected(self):
        result = self.invoke(RUSTFLAGS="-Clink-arg=/tmp/cache\x1fdir/lib.o")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("RUSTFLAGS contains the encoded argument separator", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_separator_in_registry_path_is_rejected(self):
        result = self.invoke(CARGO_HOME="/synthetic/cache\x1fdir")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Cargo registry path contains the encoded argument separator", result.stderr)
        self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
