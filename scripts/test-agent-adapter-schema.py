"""Regression for the published adapter schemas (requires jsonschema 4.x)."""
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator


class DiscoveryContract(unittest.TestCase):
    def test_discovery_paths(self):
        schemas = Path(__file__).resolve().parents[1] / "docs" / "schemas"
        for version in ("1", "2"):
            schema = json.loads((schemas / f"agent-adapter-v{version}.schema.json").read_text(encoding="utf-8"))
            Draft202012Validator.check_schema(schema)
            validator = Draft202012Validator(schema)
            base = {
                "adapter_api": version, "id": "sample", "supported_scopes": ["project"],
                "projection_methods": ["copy"], "skill_entrypoint": "SKILL.md",
            }
            if version == "1":
                field, path = "default_skill_dirs", "/example/skills"
            else:
                base.update(visibility={}, reload={"strategy": "unknown", "hot_reload": False})
                field, path = "discovery_roots", {
                    "scope": "project", "role": "manual", "path": "/example/skills",
                    "scan_eligible": False,
                }
            for automatic in (None, False, True):
                caps = {} if automatic is None else {"automatic_discovery": automatic}
                for paths in (None, [], [path]):
                    with self.subTest(version=version, automatic=automatic, paths=paths):
                        record = {**base, "capabilities": caps}
                        if paths is not None:
                            record[field] = paths
                        expected = bool(paths) or (
                            automatic is not True and (version == "1" or paths is not None)
                        )
                        self.assertEqual(validator.is_valid(record), expected)


if __name__ == "__main__":
    unittest.main()
