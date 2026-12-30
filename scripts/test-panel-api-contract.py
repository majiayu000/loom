"""Keep the published Panel API routes and envelope aligned with code."""
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]


def source(path):
    return (ROOT / path).read_text(encoding="utf-8")


def router_routes():
    router = source("src/panel/mod.rs").split("fn panel_router(", 1)[1]
    registrations = re.findall(
        r'\.route\(\s*"(/api/v1/[^"]+)",\s*(.*?)\s*,?\s*\)\s*(?=\.route\b|\.layer\b|\.with_state\b)',
        router,
        flags=re.S,
    )
    return {
        (method.upper(), path)
        for path, handlers in registrations
        for method in re.findall(r"\b(get|post)\(", handlers)
    }


class PanelApiContractTest(unittest.TestCase):
    def test_read_routes_match_router(self):
        docs = source("docs/LOOM_API_CONTRACT.md")
        declared = set(re.findall(r"(?m)^GET (/api/v1/\S+)$", docs))
        actual = {path for method, path in router_routes() if method == "GET"}
        self.assertTrue(actual)
        self.assertSetEqual(declared, actual)

    def test_mutation_routes_match_router(self):
        docs = source("docs/LOOM_API_CONTRACT.md")
        declared = set(re.findall(r"(?m)^POST (/api/v1/\S+)$", docs))
        actual = {path for method, path in router_routes() if method == "POST"}
        self.assertTrue(actual)
        self.assertSetEqual(declared, actual)

    def test_envelope_example_includes_current_contract_version(self):
        docs = source("docs/LOOM_API_CONTRACT.md")
        [example] = [json.loads(block) for block in re.findall(r"(?ms)^```json\n(.*?)^```$", docs)
                     if '"ok"' in block and '"cmd"' in block]
        envelope = source("src/envelope.rs").split("pub struct Envelope {", 1)[1].split("\n}", 1)[0]
        fields = set(re.findall(r"(?m)^\s*pub (\w+):", envelope))
        self.assertIn("cli_contract_version", fields)
        self.assertSetEqual(set(example), fields)
        version = re.search(r'pub const CLI_CONTRACT_VERSION: &str = "([^"]+)";',
                            source("src/cli_contract.rs"))
        self.assertIsNotNone(version)
        self.assertEqual(example["cli_contract_version"], version[1])


if __name__ == "__main__":
    unittest.main()
