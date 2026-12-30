"""Regression for the public JSON Schema (requires Python's jsonschema package)."""
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator


SCHEMA = Path(__file__).resolve().parents[1] / "docs/schemas/agent-plan-v1.schema.json"
DIGEST = "sha256:" + "a" * 64


def sample(operation, direction, source_digest):
    p = dict(protocol_version="1.0", schema_version="1.0", plan_id="plan_demo",
             operation=operation, safe_to_apply=True, effects=[], conflicts=[], risks=[],
             required_approvals=[], recovery={"rollback_supported": True},
             guards=dict(root="registry", registry_head="head", skill="demo",
                         source_digest=source_digest))
    if direction is not None:
        p["request_scope"] = dict(skill="demo", direction=direction, instance=None,
                                  agent=None, workspace_argument=None, workspace=None,
                                  profile=None, require_runtime=False,
                                  accept_restart_required=False, push_remote=False)
    if operation == "converge":
        p.update(schema_version="1.3", plan_digest=DIGEST, selectors={}, source={},
                 input={}, preflight={}, input_conflicts=[], registry={}, projections=[],
                 visibility=[], required_axes=[], requires_digest_confirmation=True,
                 execution_enabled=True)
    return p


class TeamPlanSchema(unittest.TestCase):
    def test_source_guards_by_plan_kind(self):
        schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(schema)
        validator = Draft202012Validator(schema)
        for op, direction in [("converge", "team"), ("converge", "source"),
                              ("converge", "projection"), ("converge", "other"),
                              ("converge", None), ("use", None), ("use", "team")]:
            for guard in [DIGEST, "absent", "", "sha256:bad", None]:
                with self.subTest(op=op, direction=direction, guard=guard):
                    valid = ((op, direction) == ("converge", "team")
                             and guard in (DIGEST, "absent")) or (
                        (op, direction) in (("converge", "source"), ("converge", "projection"),
                                            ("use", None)) and guard == DIGEST)
                    self.assertEqual(validator.is_valid(sample(op, direction, guard)), valid)


if __name__ == "__main__":
    unittest.main()
