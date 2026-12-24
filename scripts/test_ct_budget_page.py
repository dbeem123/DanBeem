"""Tests for the budget and Medicaid page: data rules, generated page and links from every 2027 topic."""
from __future__ import annotations

import copy
import json
import unittest

import build_ct_budget_page as B


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


class BudgetPageTests(unittest.TestCase):
    def setUp(self):
        self.doc = load(B.CONTEXT)
        self.props = load(B.DATA / "ct_ltcop_proposals_2027.json")

    def test_data_is_valid_and_page_is_current(self):
        self.assertEqual(B.problems(self.doc, self.props), [])
        self.assertEqual(B.OUT.read_text(encoding="utf-8"), B.render(self.doc, self.props), "Run python scripts/build_ct_budget_page.py")

    def test_every_topic_has_a_cost_section_even_with_no_estimate(self):
        page = B.render(self.doc, self.props)
        for p in self.props["proposals"]:
            self.assertIn(f'id="cost-{p["id"]}"', page)
        self.assertEqual(page.count("No official estimate found.</p>"), sum(1 for v in self.doc["costs"].values() if not v))

    def test_unofficial_or_missing_source_fails(self):
        bad = copy.deepcopy(self.doc)
        next(iter(bad["sources"].values()))["url"] = "https://example.com/x"
        bad["key_facts"][0]["sources"] = ["nope"]
        found = "\n".join(B.problems(bad, self.props))
        self.assertIn("needs an official https link", found)
        self.assertIn("unknown source nope", found)

    def test_missing_topic_fails(self):
        bad = copy.deepcopy(self.doc)
        del bad["costs"]["p27-1-2"]
        self.assertTrue(any("cover every 2027 proposal" in x for x in B.problems(bad, self.props)))

    def test_page_is_not_indexed_and_is_independent(self):
        page = B.OUT.read_text(encoding="utf-8")
        self.assertIn('name="robots" content="noindex', page)
        self.assertIn("not affiliated with the Connecticut Long Term Care Ombudsman Program", page)


if __name__ == "__main__":
    unittest.main()
