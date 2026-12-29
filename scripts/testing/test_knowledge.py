import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.knowledge import check, search


class KnowledgeTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.vault = self.root / "docs/knowledge"
        self.vault.mkdir(parents=True)
        self.source = self.root / "receipt.py"
        self.source.write_text("def receipt(): pass\n")
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        subprocess.run(["git", "-C", str(self.root), "add", "receipt.py"], check=True)
        self.home = self.vault / "Home.md"
        self.home.write_text("# Home\n[Chat](Chat.md)\n")
        self.topic = self.vault / "Chat.md"
        self.topic.write_text("---\ntags: [blue-ticks]\n---\n# Chat receipts\n\n"
                              "Observe the sender after reading.\n\n## Evidence\n\n"
                              "- [Handler](../../receipt.py) `def receipt(`\n")

    def test_valid_vault(self):
        self.assertEqual(check(self.root), (2, 1, []))

    def test_search_uses_tags_and_title_before_body(self):
        (self.vault / "Other.md").write_text("# Other\nLook for blue ticks in chat.\n")
        self.assertEqual(search(self.root, "CHAT blue ticks")[0][1], "Chat receipts")
        self.assertEqual(search(self.root, "unrelated"), [])

    def test_missing_marker_and_unindexed_topic(self):
        self.source.write_text("def renamed(): pass\n")
        self.home.write_text("# Home\n")
        errors = "\n".join(check(self.root)[2])
        self.assertIn("source marker missing", errors)
        self.assertIn("missing topic link", errors)

    def test_untracked_source_rejected(self):
        subprocess.run(["git", "-C", str(self.root), "rm", "--cached", "-q", "receipt.py"], check=True)
        self.assertIn("must cite tracked source", "\n".join(check(self.root)[2]))

    def test_invalid_links(self):
        (self.vault / "escape").symlink_to(self.root.parent)
        with self.home.open("a") as stream:
            stream.write("[Missing](unknown.md) [External](escape)\n")
        errors = "\n".join(check(self.root)[2])
        self.assertIn("invalid repository link unknown.md", errors)
        self.assertIn("invalid repository link escape", errors)

    def test_absent_evidence_rejected(self):
        self.topic.write_text("# Chat\ntags: [chat]\n")
        self.assertIn("missing evidence", "\n".join(check(self.root)[2]))
