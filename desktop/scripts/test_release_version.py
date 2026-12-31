import unittest

from check_release_version import require_matching_version


class ReleaseVersionTests(unittest.TestCase):
    def test_exact_tag(self):
        for version in ["0.2.0", "2.10.3", "1.2.3-rc.1", "1.2.3-rc.1+build.7"]:
            with self.subTest(version=version):
                require_matching_version("v" + version, {"version": version})

    def test_mismatched_or_incomplete_metadata(self):
        for tag, config in [
            ("v0.2.0", {"version": "0.1.0"}),
            ("v1.2.3", {"version": "1.2.3-rc.1"}),
            ("v1.2.3-rc.1", {"version": "1.2.3"}),
            ("0.2.0", {"version": "0.2.0"}),
            ("v", {"version": ""}),
            ("v0.2.0", {}),
            ("v2", {"version": 2}),
            ("v0.2.0", []),
        ]:
            with self.subTest(tag=tag, config=config), self.assertRaises(ValueError):
                require_matching_version(tag, config)


if __name__ == "__main__":
    unittest.main()
