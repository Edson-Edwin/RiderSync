import unittest
from pathlib import Path

import yaml


WORKFLOW = Path(__file__).resolve().parents[2] / ".github/workflows/security.yml"


class SecuritySelectionTest(unittest.TestCase):
    def test_only_matching_pushes_can_skip_scanning_or_supply_proof(self):
        job = yaml.safe_load(WORKFLOW.read_text())["jobs"]["source"]
        steps = {step["id"]: step for step in job["steps"] if "id" in step}
        self.assertEqual(steps["reuse"]["if"], "github.event_name == 'push'")
        self.assertEqual(steps["reuse"]["run"], "python3 scripts/ci/reuse.py security.yml source")
        self.assertEqual(steps["scan"]["if"], "steps.reuse.outputs.reused != 'true'")
        marker = job["steps"][-1]
        self.assertEqual(marker["name"], "Verified selection ${{ steps.reuse.outputs.key }}")
        self.assertIn("steps.scan.outcome == 'success'", marker["if"])
        self.assertIn("steps.reuse.outputs.key != ''", marker["if"])
        self.assertIn("github.run_attempt == '1'", marker["if"])

    def test_fresh_image_scans_include_each_application_dockerfile(self):
        job = yaml.safe_load(WORKFLOW.read_text())["jobs"]["images"]
        self.assertEqual(job["if"], "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'")
        units = {item["unit"] for item in job["strategy"]["matrix"]["include"]}
        root = WORKFLOW.parents[2]
        expected = {f.parent.name for f in root.glob("services/*/Dockerfile")}
        self.assertEqual(units, expected | {"frontend", "gateway"})
        self.assertNotIn("reuse", str(job["steps"]))
