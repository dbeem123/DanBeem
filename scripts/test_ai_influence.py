"""Tests for the AI Money & Influence dataset, build and checker.  python3 -m unittest scripts/test_ai_influence.py"""
import copy
import csv
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_ai_influence as B  # noqa: E402
import check_ai_influence_sources as C  # noqa: E402


class DatasetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.D = B.load()

    def problems(self, mutate):
        D = copy.deepcopy(self.D)
        mutate(D)
        return B.validate(D)

    def test_current_dataset_is_valid(self):
        self.assertEqual(list(B.validate(self.D)), [])

    def test_every_collection_has_records(self):
        for coll in ("entities", "sources", "bills", "money", "positions", "evaluator_disclosures", "harms", "events", "cases", "changes", "gaps"):
            self.assertTrue(self.D[coll], coll)

    def test_ids_unique_and_prefixed(self):
        seen = set()
        for coll, prefix in B.COLLECTIONS.items():
            for r in self.D[coll]:
                self.assertTrue(r["id"].startswith(prefix + "-"), r["id"])
                self.assertNotIn(r["id"], seen)
                seen.add(r["id"])

    def test_duplicate_id_rejected(self):
        P = self.problems(lambda D: D["money"].append(copy.deepcopy(D["money"][0])))
        self.assertTrue(any("duplicate id" in p for p in P))

    def test_dangling_reference_rejected(self):
        P = self.problems(lambda D: D["money"][0].__setitem__("payer", "ent-does-not-exist"))
        self.assertTrue(any("unknown id" in p for p in P))

    def test_missing_citation_rejected(self):
        P = self.problems(lambda D: D["events"][0].__setitem__("citations", []))
        self.assertTrue(any("needs at least one citation" in p for p in P))

    def test_citation_needs_pinpoint_and_https(self):
        def m(D):
            D["positions"][0]["citations"][0]["pinpoint"] = ""
            D["positions"][0]["citations"][0]["url"] = "http://example.org"
        P = self.problems(m)
        self.assertTrue(any("pinpoint" in p for p in P))
        self.assertTrue(any("https" in p for p in P))

    def test_unknown_amount_is_never_zero(self):
        P = self.problems(lambda D: D["money"][0].update(amount=0))
        self.assertTrue(any("amount 0" in p for p in P))
        P = self.problems(lambda D: D["money"][0].update(amount=None, amount_note=None))
        self.assertTrue(any("unknown amount" in p for p in P))

    def test_recommended_grant_cannot_be_marked_paid_without_evidence(self):
        def m(D):
            g = next(r for r in D["money"] if r["flow_type"] == "grant")
            g["status"] = "paid"
            g.pop("payment_evidence", None)
        self.assertTrue(any("payment_evidence" in p for p in self.problems(m)))

    def test_fli_encode_is_recorded_as_recommendation_not_payment(self):
        rec = [r for r in self.D["money"] if r["payer"] == "ent-fli" and r["recipient"] == "ent-encode"]
        self.assertTrue(rec, "FLI to Encode record expected")
        for r in rec:
            self.assertIn(r["status"], ("recommended", "awarded"))
            self.assertIn("SB 53", r["does_not_support"])

    def test_lobbying_amount_not_allocated_to_one_bill(self):
        def m(D):
            D["lobbying"].append({"id": "lob-test", "type": "state_disclosure", "title": "t", "bills": [D["bills"][0]["id"]],
                                  "amount": 1000, "currency": "USD", "jurisdiction": "US-CA", "summary": "s",
                                  "verification": "verified", "verified_date": "2026-12-14", "supports": "s", "does_not_support": "d",
                                  "citations": [{"url": "https://example.org", "pinpoint": "p1"}]})
        self.assertTrue(any("amount_scope" in p for p in self.problems(m)))

    def test_private_markers_rejected(self):
        for bad in ("contact me at someone@example.com", "C:\\Users\\Dan\\notes.txt", "call 860-555-1212", "INTERNAL ONLY"):
            P = self.problems(lambda D, bad=bad: D["events"][0].__setitem__("summary", bad))
            self.assertTrue(P, bad)

    def test_raw_leads_field_rejected(self):
        P = self.problems(lambda D: D["money"][0].__setitem__("leads", ["x"]))
        self.assertTrue(any("not allowed" in p for p in P))

    def test_incidents_are_reports(self):
        for h in self.D["harms"]:
            if h["harm_type"] == "incident":
                self.assertEqual(h["record_kind"], "report", h["id"])

    def test_unverified_items_are_listed_as_gaps_or_flagged(self):
        flagged = [r for c in B.CITED for r in self.D[c] if r["verification"] != "verified"]
        self.assertTrue(all(r.get("does_not_support") for r in flagged))

    def test_sb53_case_has_scope_versions_and_attribution_labels(self):
        case = self.D["cases"][0]
        bill = next(b for b in self.D["bills"] if b["id"] == case["bill"])
        self.assertGreaterEqual(len(bill["versions"]), 3)
        self.assertIn("local", bill["scope"]["local_model_note"].lower())
        evts = [e for e in self.D["events"] if e["case"] == case["id"]]
        self.assertTrue(any(e.get("attribution") == "not_established" for e in evts))
        self.assertTrue(case["no_role_found"])

    def test_no_entity_is_linked_without_a_record(self):
        # every entity listed in a case's no_role_found must not appear as an actor in that case's events
        for case in self.D["cases"]:
            none = {x["entity"] for x in case["no_role_found"]}
            for e in self.D["events"]:
                if e["case"] == case["id"]:
                    self.assertFalse(none & set(e.get("actors", [])), e["id"])


class BuildTests(unittest.TestCase):
    def test_build_is_current(self):
        D = B.load()
        for path, text in B.build(D).items():
            self.assertTrue(path.exists(), path)
            self.assertEqual(path.read_text(encoding="utf-8"), text, f"{path} is stale; run scripts/build_ai_influence.py")

    def test_public_build_contains_only_dataset_fields(self):
        bundle = json.loads((B.OUT / "ai_influence.json").read_text())
        self.assertEqual(set(bundle), {"meta", "vocab", "methodology", *B.COLLECTIONS})
        text = json.dumps(bundle)
        for rx, label in B.PRIVATE_PATTERNS:
            hits = [m.group(0) for m in rx.finditer(text) if "http" not in text[max(0, m.start() - 200):m.start()].split('"')[-1]]
            self.assertFalse(hits, label)

    def test_csv_rows_match_json_and_unknown_amount_blank(self):
        D = B.load()
        for coll, cols in B.FLAT.items():
            rows = list(csv.DictReader(io.StringIO((B.OUT / "csv" / f"{coll}.csv").read_text())))
            self.assertEqual(len(rows), len(D[coll]), coll)
            self.assertEqual(list(rows[0].keys()) if rows else cols, cols)
        for r in csv.DictReader(io.StringIO((B.OUT / "csv" / "money.csv").read_text())):
            self.assertNotEqual(r["amount"], "0")

    def test_page_files_present(self):
        for f in ("index.html", "ai-influence.js", "ai-influence.css"):
            self.assertTrue((B.ROOT / "ai-influence" / f).exists(), f)


class CheckerTests(unittest.TestCase):
    def test_offline_run_reports_could_not_check_and_manual_separately(self):
        with tempfile.TemporaryDirectory() as t:
            C.main(["--offline", "--out", t])
            report = (Path(t) / "report.md").read_text()
            proposed = json.loads((Path(t) / "proposed_changes.json").read_text())
        self.assertIn("Nothing was published", report)
        self.assertIn("Manual", report)
        sources = json.loads(C.SOURCES.read_text())
        auto = [s for s in sources if (s.get("check") or {}).get("method", "manual") != "manual"]
        self.assertEqual(len(proposed["source_updates"]), len(auto))
        self.assertTrue(all(u["check_result"] == "could_not_check" for u in proposed["source_updates"]))

    def test_fingerprint_ignores_scripts_and_whitespace(self):
        a = C.visible_text_hash("<p>Hello   world</p><script>var t=1</script>")
        b = C.visible_text_hash("<p>Hello world</p>\n<script>var t=2</script>")
        self.assertEqual(a, b)
        self.assertNotEqual(a, C.visible_text_hash("<p>Hello there</p>"))

    def test_checker_never_writes_dataset(self):
        before = {p: p.read_bytes() for p in (B.SRC).glob("*.json")}
        with tempfile.TemporaryDirectory() as t:
            C.main(["--offline", "--out", t])
        self.assertEqual(before, {p: p.read_bytes() for p in (B.SRC).glob("*.json")})


if __name__ == "__main__":
    unittest.main()
