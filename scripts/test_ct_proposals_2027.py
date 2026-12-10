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
        self.assertEqual(self.s["bills"], [], "2027 bills are added only after verification on cga.ct.gov")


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


class FiscalAnalysisTests(unittest.TestCase):
    """Historical evidence: OFA/OLR analysis file, validator and importer."""

    @classmethod
    def setUpClass(cls):
        import validate_ct_fiscal_analysis as FA
        cls.FA = FA
        cls.doc = load(FA.PUBLIC)

    def good(self):
        return {"id": "t-1", "doc_type": "OFA fiscal note", "year": 2026, "bill": "HB 5300", "bill_version": "File No. 43",
                "doc_date": "2026-03-16", "title": "T", "url": "https://www.cga.ct.gov/2026/FN/PDF/2026HB-05300-R000043-FN.PDF",
                "findings": "Cost.", "figures": [{"amount": "$1", "fiscal_year": "FY 27", "level": "state"}],
                "pinpoint": "p. 1", "verification": "verified", "verified_on": "2026-12-09"}

    def test_repo_file_passes_and_covers_16(self):
        self.assertEqual(self.FA.problems(copy.deepcopy(self.doc)), [])
        self.assertEqual(len(self.doc["by_proposal"]), 16)

    def test_hb5300_pilot_present(self):
        urls = [e["url"] for e in self.doc["by_proposal"]["p27-6-3"]]
        self.assertIn("https://www.cga.ct.gov/2026/FN/PDF/2026HB-05300-R000043-FN.PDF", urls)

    def test_unverified_entry_rejected_in_public_file(self):
        e = self.good(); e["verification"] = "needs_verification"
        self.assertTrue(any("only verified" in x for x in self.FA.entry_problems(e, "x", True)))

    def test_schema_errors_fail(self):
        for key, bad in (("doc_type", "Blog post"), ("url", "https://example.com/x.pdf"), ("doc_date", "March 2026"), ("bill_version", "")):
            e = self.good(); e[key] = bad
            self.assertTrue(self.FA.entry_problems(e, "x", True), key)
        e = self.good(); e["figures"] = [{"amount": "$1", "fiscal_year": "FY 27", "level": "county"}]
        self.assertTrue(self.FA.entry_problems(e, "x", True))
        e = self.good(); e["findings"] = '"' + " ".join(["word"] * 16) + '"'
        self.assertTrue(any("quote" in x for x in self.FA.entry_problems(e, "x", True)))

    def test_importer_never_overwrites_and_dedupes(self):
        import tempfile, importlib
        import import_fiscal_analysis as I
        with tempfile.TemporaryDirectory() as td:
            pub, leads = Path(td) / "pub.json", Path(td) / "leads.json"
            doc = {"schema_version": "x", "by_proposal": {"p27-6-3": [self.good()]}}
            pub.write_text(json.dumps(doc))
            before = pub.read_text()
            ledger = Path(td) / "l.json"
            ledger.write_text(json.dumps({"6.3": {"sources": [
                {"official_url": "https://prdext3.cga.ct.gov/2026/FN/PDF/2026HB-05300-R000043-FN.PDF", "claim_supported": "lead"},
                {"official_url": "https://www.cga.ct.gov/2025/FN/PDF/2025HB-06775-R000025-FN.PDF", "claim_supported": "lead"},
                {"official_url": "https://www.cga.ct.gov/2025/FN/PDF/2025HB-06775-R000025-FN.PDF", "claim_supported": "dup"},
                {"official_url": "https://www.cga.ct.gov/2025/ACT/PA/PDF/2025PA-00016-R00HB-06771-PA.PDF", "claim_supported": "not fiscal"}]}}))
            with mock.patch.object(I.V, "PUBLIC", pub), mock.patch.object(I.V, "LEADS", leads), mock.patch.object(I.V, "ROOT", Path(td)):
                I.cmd_import([str(ledger)])
            self.assertEqual(pub.read_text(), before)
            got = json.loads(leads.read_text())["by_proposal"]["p27-6-3"]
            self.assertEqual(len(got), 1)
            self.assertEqual(got[0]["verification"], "needs_verification")
            self.assertIn("HB 6775", got[0]["bill"])

    def test_every_entry_names_a_confirmed_version(self):
        for pid, entries in self.doc["by_proposal"].items():
            for e in entries:
                self.assertNotRegex(e["bill_version"].lower(), r"to confirm|unknown|\?", f"{pid} {e['id']}")
                if e["doc_type"] == "OLR report":
                    self.assertRegex(e["bill_version"], r"\d{4}-R-\d{4}", e["id"])

    def test_no_workgroup_outcome_or_unofficial_regulation_in_analysis(self):
        blob = json.dumps(self.doc).lower()
        for bad in ("workgroup recommend", "working group recommend", "group's recommendations", "the working group found",
                    "cornell", "eregulations", "law.cornell", "portal.ct.gov/-/media/dss"):
            self.assertNotIn(bad, blob)

    def test_management_certificate_penalties_read_in_signed_acts(self):
        p = {x["id"]: x for x in load(DATA / "ct_ltcop_proposals_2027.json")["proposals"]}["p27-2-2"]
        hit = [c for c in p["current_law"] if "PA 26-76" in c["citation"] and "PA 26-68" in c["citation"]]
        self.assertEqual(len(hit), 1)
        self.assertEqual(hit[0]["verification"], "verified")
        self.assertIn("2026PA-00076", hit[0]["url"])
        self.assertNotIn("not fully read", json.dumps(p["current_law"]))

    def test_leads_file_is_local_only(self):
        self.assertTrue(str(self.FA.LEADS.relative_to(ROOT)).startswith("_local-review"))
        import subprocess
        tracked = subprocess.run(["git", "ls-files", "_local-review"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
        self.assertEqual(tracked, "")


class ResearchEvidenceTests(unittest.TestCase):
    """Data and research: research_evidence_by_proposal.json, its validator and the content rules for public figures."""

    @classmethod
    def setUpClass(cls):
        import validate_ct_research_evidence as RE
        cls.RE = RE
        cls.doc = load(RE.PUBLIC)
        cls.entries = [e for v in cls.doc["by_proposal"].values() for e in v]

    def good(self):
        return {"id": "t-1", "source_type": "federal dataset", "publisher": "CMS", "title": "T", "period": "2026",
                "value": "5 citations", "denominator": "190 homes", "finding": "Five.", "caveats": ["Counts citations."],
                "url": "https://data.cms.gov/x", "pinpoint": "col", "method": None, "verification": "verified",
                "verified_on": "2026-12-10"}

    def test_repo_file_passes_and_covers_16(self):
        self.assertEqual(self.RE.problems(copy.deepcopy(self.doc)), [])
        self.assertEqual(list(self.doc["by_proposal"]), [p["id"] for p in load(DATA / "ct_ltcop_proposals_2027.json")["proposals"]])

    def test_good_entry_passes(self):
        self.assertEqual(self.RE.entry_problems(self.good(), "x"), [])

    def test_missing_caveats_or_denominator_fail(self):
        for key, bad in (("caveats", []), ("caveats", [""]), ("denominator", None), ("source_type", "blog"),
                         ("url", "http://x"), ("verification", "needs_verification"), ("period", "")):
            e = self.good(); e[key] = bad
            self.assertTrue(self.RE.entry_problems(e, "x"), key)
        e = self.good(); e["value"] = None; e["denominator"] = None; e["finding"] = "About 4.5% were cited."
        self.assertTrue(any("denominator" in x for x in self.RE.entry_problems(e, "x")))

    def test_advocacy_analysis_must_be_labeled(self):
        e = self.good(); e["source_type"] = "advocacy analysis"; e["publisher"] = "LTCCC"
        self.assertTrue(any("advocacy" in x for x in self.RE.entry_problems(e, "x")))
        for x in self.entries:
            if "nursinghome411" in x["url"]:
                self.assertEqual(x["source_type"], "advocacy analysis", x["id"])
                self.assertIn("advocacy organization", x["publisher"])

    def test_staffing_comparison_is_not_a_legal_finding(self):
        e = {x["id"]: x for x in self.entries}["re-4-1-ltccc-expected-staffing"]
        self.assertTrue(any("not a legal finding" in c for c in e["caveats"]))
        self.assertIn("192", e["denominator"])

    def test_paid_hours_caution_and_penalties_not_collected(self):
        ids = {x["id"]: x for x in self.entries}
        self.assertTrue(any("payroll-based journal" in c for c in ids["re-4-1-dss-paid-hours"]["caveats"]))
        pen = ids["re-7-1-cms-penalties"]
        self.assertTrue(any("not amounts collected" in c for c in pen["caveats"]))
        self.assertTrue(any("not Connecticut state licensure" in c for c in pen["caveats"]))

    def test_immediate_jeopardy_never_added_to_g_plus(self):
        blob = json.dumps(self.doc)
        self.assertNotIn("351", blob)  # 273 G+ already includes the 78 IJ citations
        s = {x["id"]: x for x in self.entries}["re-7-1-ltccc-citation-summary"]
        self.assertIn("including 78", s["value"])

    def test_private_examples_stay_out_and_coreq_is_abstract_only(self):
        e = self.good(); e["finding"] = "Aaron Manor reported $299,284."
        self.assertTrue(any("private" in x for x in self.RE.entry_problems(e, "x")))
        public = "".join((ROOT / g).read_text(encoding="utf-8") for g in
                         ("data/research_evidence_by_proposal.json", "data/ct_ltcop_proposals_2027.json"))
        for bad in ("Aaron Manor", "April Time", "299,284", "256,907", "42,377"):
            self.assertNotIn(bad, public)

        rows = load(DATA / "research_evidence_by_proposal.json")["by_proposal"]["p27-3-1"]
        article, = [row for row in rows if "43066991" in row["url"]]
        self.assertIn("per the published abstract", article["finding"].lower())
        self.assertIn("associations, not causes", " ".join(article["caveats"]))
        for term in ("for-profit", "staffing", "star rating", "race", "regression"):
            self.assertNotIn(term, article["finding"].lower())

    def test_ownership_disclosure_correction(self):
        p = {x["id"]: x for x in load(DATA / "ct_ltcop_proposals_2027.json")["proposals"]}["p27-2-1"]
        self.assertIn("already collects", p["problem"])
        hit = [c for c in p["current_law"] if "related-party profit and loss" in c["citation"]]
        self.assertEqual(len(hit), 1)
        self.assertEqual(hit[0]["verification"], "verified")
        self.assertIn("2023PA-00048", hit[0]["url"])
        self.assertNotIn("No Connecticut data located on nursing home property transactions.", json.dumps(p, ensure_ascii=False))

    def test_leads_file_is_local_only(self):
        self.assertTrue(str(self.RE.LEADS.relative_to(ROOT)).startswith("_local-review"))


class PreservationTests(unittest.TestCase):
    """Existing deep links and verified testimony must be unchanged by the history work."""

    def test_testimony_and_anchors_unchanged_from_baseline(self):
        import subprocess
        base = subprocess.run(["git", "show", "919a1ece:data/testimony_by_proposal.json"], cwd=ROOT, capture_output=True, text=True)
        if base.returncode != 0:
            self.skipTest("baseline commit not available")
        old, new = json.loads(base.stdout), load(DATA / "testimony_by_proposal.json")
        self.assertEqual(sum(len(v) for v in new["by_proposal"].values()), 50)
        self.assertEqual(old["by_proposal"], new["by_proposal"])
        raw = subprocess.run(["git", "show", "919a1ece:data/testimony_by_proposal.json"], cwd=ROOT, capture_output=True).stdout
        self.assertEqual(raw, (DATA / "testimony_by_proposal.json").read_bytes(), "testimony file must stay byte-identical")
        oldp = json.loads(subprocess.run(["git", "show", "919a1ece:data/ct_ltcop_proposals_2027.json"], cwd=ROOT, capture_output=True, text=True).stdout)
        self.assertEqual([p["id"] for p in oldp["proposals"]], [p["id"] for p in load(DATA / "ct_ltcop_proposals_2027.json")["proposals"]])


if __name__ == "__main__":
    unittest.main(verbosity=1)
