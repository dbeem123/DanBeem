"""Tests for the 2027 proposals workspace: validator, bill-linking rules, fixture placement and labeling,
identity wording, past-testimony data, and a leak check against any local review files.

Run: python scripts/test_ct_proposals_2027.py
"""
from __future__ import annotations

import copy
import json
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import validate_ct_proposals_2027 as V  # noqa: E402

DATA = ROOT / "data"
LOCAL_REVIEW = ROOT / "_local-review" / "review_data.json"
PUBLIC_GLOBS = ["data/*.json", "data/fixtures/*.json", "legislation/**/*.html", "Assets/ct-*.js", "docs/ct_*.md", "scripts/*.py"]


def load(p: Path):
    return json.loads(p.read_text(encoding="utf-8"))


class WithData(unittest.TestCase):
    """Runs the validator against in-memory copies so mutations never touch disk."""

    def run_with(self, proposals=None, session=None, fixture=None):
        real_load = V.load
        overrides = {V.PROPOSALS: proposals, V.SESSION: session, V.FIXTURE: fixture}

        def fake(path):
            if overrides.get(path) is not None:
                return copy.deepcopy(overrides[path])
            return real_load(path)
        with mock.patch.object(V, "load", side_effect=fake):
            return V.problems()


class ValidatorTests(WithData):
    def setUp(self):
        self.p = load(V.PROPOSALS)
        self.s = load(V.SESSION)
        self.f = load(V.FIXTURE) if V.FIXTURE.exists() else None

    def test_repo_data_passes(self):
        self.assertEqual(V.problems(), [])

    def test_sixteen_in_order(self):
        self.assertEqual([p["number"] for p in self.p["proposals"]], V.EXPECTED)

    def test_no_bill_never_has_bills(self):
        self.p["proposals"][0]["bills"] = ["2027-sb1"]
        self.assertTrue(any("no_bill but bills" in x for x in self.run_with(proposals=self.p)))

    def test_unresolved_ref_fails(self):
        self.p["proposals"][0]["crosswalk"]["refs"].append({"kind": "thread", "ref": "made-up"})
        self.assertTrue(any("does not resolve" in x for x in self.run_with(proposals=self.p)))

    def test_private_key_rejected(self):
        self.p["proposals"][0]["draft_text"] = "x"
        out = self.run_with(proposals=self.p)
        self.assertTrue(any("forbidden key" in x for x in out))

    def test_position_key_rejected(self):
        self.p["proposals"][2]["position"] = "support"
        self.assertTrue(any("forbidden key" in x for x in self.run_with(proposals=self.p)))

    def test_one_way_see_also_fails(self):
        self.p["proposals"][15]["see_also"] = []
        self.assertTrue(any("not two-way" in x for x in self.run_with(proposals=self.p)))

    @unittest.skipUnless(V.FIXTURE.exists(), "local test fixture is not distributed")
    def test_fixture_bill_in_real_file_fails(self):
        self.s["bills"] = [copy.deepcopy(self.f["bills"][0])]
        self.assertTrue(any("test fixture bill in the real session file" in x for x in self.run_with(session=self.s)))

    @unittest.skipUnless(V.FIXTURE.exists(), "local test fixture is not distributed")
    def test_fixture_must_be_labeled(self):
        self.f["test_fixture"] = False
        self.assertTrue(any("must be marked test_fixture" in x for x in self.run_with(fixture=self.f)))

    @unittest.skipUnless(V.FIXTURE.exists(), "local test fixture is not distributed")
    def test_fixture_cannot_link_cga(self):
        self.f["bills"][0]["bill_status_url"] = "https://www.cga.ct.gov/asp/cgabillstatus/cgabillstatus.asp?which_year=2027&bill_num=1"
        self.assertTrue(any("must not link real CGA" in x for x in self.run_with(fixture=self.f)))

    @unittest.skipUnless(V.FIXTURE.exists(), "local test fixture is not distributed")
    def test_unknown_proposal_link_fails(self):
        self.f["bills"][0]["proposals"] = [{"id": "p27-9-9", "relation": "whole"}]
        self.assertTrue(any("unknown proposal" in x for x in self.run_with(fixture=self.f)))

    @unittest.skipUnless(V.FIXTURE.exists(), "local test fixture is not distributed")
    def test_fixture_covers_many_to_many(self):
        per_bill = [len(b["proposals"]) for b in self.f["bills"]]
        per_prop: dict[str, int] = {}
        for b in self.f["bills"]:
            for x in b["proposals"]:
                per_prop[x["id"]] = per_prop.get(x["id"], 0) + 1
        self.assertGreater(max(per_bill), 1, "one bill should carry several proposals")
        self.assertGreater(max(per_prop.values()), 1, "one proposal should have several bills")
        self.assertTrue({"substitute", "omnibus"} & {x["relation"] for b in self.f["bills"] for x in b["proposals"]})

    def test_every_section_has_five_parts(self):
        for p in self.p["proposals"]:
            self.assertTrue(p["id"].startswith("p27-"), p["id"])
            self.assertTrue(p["summary"].strip(), p["id"])
            for part in ("current_law", "ct_history", "reading", "open_questions"):
                self.assertTrue(p[part], f"{p['id']} {part}")

    def test_missing_summary_fails(self):
        self.p["proposals"][4]["summary"] = ""
        self.assertTrue(any("plain-language summary" in x for x in self.run_with(proposals=self.p)))

    def test_claim_without_verification_status_fails(self):
        del self.p["proposals"][0]["current_law"][0]["verification"]
        self.assertTrue(any("verification status" in x for x in self.run_with(proposals=self.p)))

    def test_unknown_key_rejected(self):
        self.p["proposals"][0]["notes_for_me"] = "x"
        self.assertTrue(any("unknown key" in x for x in self.run_with(proposals=self.p)))

    def test_fixture_not_in_published_paths(self):
        self.assertFalse((DATA / "fixtures").exists() and any((DATA / "fixtures").iterdir()))
        self.assertTrue(V.FIXTURE.is_relative_to(ROOT / "_dev" / "fixtures"))
        self.assertTrue(str(V.FIXTURE.relative_to(ROOT)).startswith("_dev"))

    def test_real_2027_file_has_no_invented_bills(self):
        """2027 bills are added only after verification on cga.ct.gov: real numbers, official 2027 status links, dated actions."""
        self.assertFalse(self.s.get("test_fixture"))
        for b in self.s["bills"]:
            self.assertRegex(b["bill"], r"^(HB|SB|HJ|SJ|HR|SR) \d+$")
            self.assertRegex(b["bill_status_url"], r"^https://([a-z0-9-]+\.)?cga\.ct\.gov/", b["bill"])
            self.assertIn("which_year=2027", b["bill_status_url"], b["bill"])
            self.assertIn(b["bill"].split()[1].lstrip("0"), b["bill_status_url"], b["bill"])
            self.assertRegex(b.get("latest_action_date") or "", r"^\d{4}-\d{2}-\d{2}$", b["bill"])


class IdentityTests(unittest.TestCase):
    def test_label_disclaims_program(self):
        d = load(V.PROPOSALS)
        self.assertIn("Not a position of the Long Term Care Ombudsman Program", d["label"])

    def test_no_program_agenda_claims(self):
        bad = re.compile(r"(?i)(LTCOP|Ombudsman Program)('s)?\s+(2027\s+)?(legislative\s+)?agenda|our agenda|program positions? (is|are)")
        for rel in ["data/ct_ltcop_proposals_2027.json", "legislation/2027/index.html", "Assets/ct-proposals-2027.js"]:
            text = (ROOT / rel).read_text(encoding="utf-8")
            self.assertIsNone(bad.search(text), rel)

    def test_page_scan_safe_wording(self):
        # The policy scan forbids this phrase in legislation pages; the UI says "model language".
        for rel in ["legislation/2027/index.html", "legislation/index.html"]:
            self.assertNotRegex((ROOT / rel).read_text(encoding="utf-8"), r"(?i)\bdraft\s+(language|text|bill|remedy)\b")


class LocalReviewLeakTests(unittest.TestCase):
    """When local review files exist on this computer, none of their wording may appear in public files.
    Keys listed in the file's own leak_check_exclude (restatements of public facts) are skipped."""

    @staticmethod
    def shingles(text: str, n: int = 8):
        words = re.findall(r"[a-z0-9$%.-]+", text.lower())
        return {" ".join(words[i:i + n]) for i in range(len(words) - n + 1)}

    def strings(self, obj, skip):
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k not in skip:
                    yield from self.strings(v, skip)
        elif isinstance(obj, list):
            for v in obj:
                yield from self.strings(v, skip)
        elif isinstance(obj, str):
            yield obj

    @unittest.skipUnless(LOCAL_REVIEW.exists(), "no local review files (expected on public checkouts)")
    def test_no_local_review_wording_in_public_files(self):
        o = load(LOCAL_REVIEW)
        skip = set(o.get("leak_check_exclude", []))
        private = set()
        for t in self.strings(o.get("proposals", []), skip):
            private |= self.shingles(t)
        # Official bill titles and the site's existing summaries of public bills may coincide.
        for rel in ("ct_ltcop_legislative_tracker.json", "ct_ltcop_act_reference.json", "ct_ltcop_bill_tracker_2026.json"):
            d = load(DATA / rel)
            for row in d.get("bills_past", []) + d.get("acts", []) + d.get("bills", []):
                private -= self.shingles(row.get("title", "")) | self.shingles(row.get("summary", ""))
        public = set()
        for g in PUBLIC_GLOBS:
            for f in ROOT.glob(g):
                public |= self.shingles(f.read_text(encoding="utf-8", errors="ignore"))
        leaks = sorted(private & public)
        self.assertEqual(leaks, [], f"local review wording found in public files: {leaks[:5]}")


class TestimonyTests(unittest.TestCase):
    def setUp(self):
        import validate_ct_testimony_by_proposal as T
        self.T = T
        self.doc = load(T.PUBLIC)
        self.fx = load(T.FIXTURE) if T.FIXTURE.exists() else None

    def test_repo_files_pass(self):
        self.assertEqual(self.T.problems(copy.deepcopy(self.doc), "public", False), [])
        if self.fx is not None:
            self.assertEqual(self.T.problems(copy.deepcopy(self.fx), "fixture", True), [])

    def test_public_file_covers_all_16_and_ships_empty(self):
        self.assertEqual(len(self.doc["by_proposal"]), 16)
        self.assertFalse(self.doc.get("test_fixture"))

    def test_verified_needs_cga_link(self):
        d = copy.deepcopy(self.doc)
        d["by_proposal"]["p27-1-1"] = [{"id": "x", "year": 2025, "author": "A", "position_stated": "support",
                                        "verification": "verified", "verified_date": "2026-12-08", "cga_url": "https://example.com/t.pdf"}]
        self.assertTrue(any("cga.ct.gov" in x for x in self.T.problems(d, "public", False)))

    def test_unknown_proposal_rejected(self):
        d = copy.deepcopy(self.doc)
        d["by_proposal"]["p27-9-9"] = []
        self.assertTrue(any("unknown proposal" in x for x in self.T.problems(d, "public", False)))

    def test_public_file_cannot_be_fixture(self):
        d = copy.deepcopy(self.doc)
        d["test_fixture"] = True
        self.assertTrue(any("test_fixture" in x for x in self.T.problems(d, "public", False)))

    def test_importer_maps_keys_and_defaults_to_unverified(self):
        import import_testimony_by_proposal as I
        self.assertEqual(I.norm_key("6.3"), "p27-6-3")
        e = I.norm_entry({"url": "https://www.cga.ct.gov/2026/x.pdf", "name": "A", "position": "support", "session": "2026"}, "p27-6-3", "2026-12-08")
        self.assertEqual(e["verification"], "needs_verification")
        e = I.norm_entry({"url": "https://www.cga.ct.gov/2026/x.pdf", "name": "A", "position": "support", "year": 2026, "verified": True}, "p27-6-3", "2026-12-08")
        self.assertEqual((e["verification"], e["cga_url"], e["author"]), ("verified", "https://www.cga.ct.gov/2026/x.pdf", "A"))
        e = I.norm_entry({"url": "http://example.com/x", "name": "A", "position": "support", "year": 2026, "verified": True}, "p27-6-3", "2026-12-08")
        self.assertEqual(e["verification"], "needs_verification")


class ResearchPassTests(unittest.TestCase):
    """v4 research pass: quotes stay short, history says what was enacted, and no 2027 filing is invented."""

    @classmethod
    def setUpClass(cls):
        cls.p = load(DATA / "ct_ltcop_proposals_2027.json")
        cls.t = load(DATA / "testimony_by_proposal.json")

    def test_testimony_quotes_are_short(self):
        for pid, entries in self.t["by_proposal"].items():
            for e in entries:
                for q in re.findall(r'"([^"]+)"', e.get("note") or ""):
                    self.assertLessEqual(len(q.split()), 15, f"{e['id']}: quote over 15 words")

    def test_verified_testimony_links_a_cga_pdf(self):
        for entries in self.t["by_proposal"].values():
            for e in entries:
                if e["verification"] == "verified":
                    self.assertRegex(e["cga_url"], r"^https://www\.cga\.ct\.gov/\d{4}/[a-z]+data/TMY/.+\.PDF$")
                    self.assertNotIn(" ", e["cga_url"])

    def test_history_entries_say_enacted_or_not(self):
        for p in self.p["proposals"]:
            for h in p["ct_history"]:
                self.assertIn(h.get("outcome"), {"enacted", "not_enacted", "background"}, p["id"])
                if "not enacted" in h["text"].lower():
                    self.assertEqual(h["outcome"], "not_enacted", h["text"][:60])

    def test_filing_check_never_claims_a_2027_bill(self):
        for p in self.p["proposals"]:
            fc = p.get("filing_check")
            self.assertTrue(fc, p["id"])
            self.assertIn("No 2027 bill verified", fc["text"])
            if p["status"] == "no_bill":
                self.assertEqual(p.get("bills", []), [])

    def test_no_mirror_or_research_only_sources_public(self):
        blob = json.dumps(self.p).lower() + json.dumps(self.t).lower()
        for bad in ("cmscompliancegroup", "mirror copy", "public_data_eligible", "research-only"):
            self.assertNotIn(bad, blob)

    def test_verified_entries_do_not_admit_they_were_unread(self):
        for p in self.p["proposals"]:
            for c in p["current_law"] + p["federal"]:
                if c["verification"] == "verified":
                    self.assertNotRegex(c["basis"].lower(), r"not read|not re-read|olr report|cornell", f"{p['id']} {c['citation']}")

    def test_multi_bill_testimony_names_the_bill_addressed(self):
        for entries in self.t["by_proposal"].values():
            for e in entries:
                if e.get("filed_under"):
                    self.assertNotEqual(e["filed_under"].split(" (")[0], e["bill"])

    def test_no_recommendation_text_in_public_research(self):
        blob = json.dumps(self.p).lower()
        for phrase in ("we recommend", "i recommend", "recommended version", "working draft", "proposed bill language", "be it enacted"):
            self.assertNotIn(phrase, blob)


if __name__ == "__main__":
    unittest.main(verbosity=1)
