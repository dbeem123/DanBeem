"""Validate data/testimony_by_proposal.json (past public-hearing testimony, by 2027 proposal id).

Rules (fail closed):
- every key in by_proposal is a known proposal id; all 16 ids are present (an empty list is fine);
- each entry has a unique id, an integer year, position_stated, author or organization, and a
  verification of 'verified' or 'needs_verification';
- a 'verified' entry needs an https cga.ct.gov cga_url, an ISO date (if given) and an ISO verified_date;
  only verified entries may be stored in the public data file;
- the public file is never marked test_fixture; the fixture in _dev/fixtures/ must be.

Usage: python scripts/validate_ct_testimony_by_proposal.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "data" / "testimony_by_proposal.json"
FIXTURE = ROOT / "_dev" / "fixtures" / "testimony_by_proposal.test_fixture.json"
PROPOSALS = ROOT / "data" / "ct_ltcop_proposals_2027.json"
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
CGA = re.compile(r"^https://([a-z0-9-]+\.)?cga\.ct\.gov/(?:[^/?#]+/)*tmy/(?:[^/?#]+/)*[^/?#]+[.]pdf(?:[?#].*)?$", re.I)
FILE_KEYS = {"schema_version", "last_updated", "note", "fields", "by_proposal", "test_fixture"}
ENTRY_KEYS = {"id", "year", "bill", "bill_title", "committee", "author", "organization", "position_stated",
              "date", "cga_url", "verification", "verified_date", "note", "filed_under"}


def problems(doc: dict, label: str, fixture: bool) -> list[str]:
    out: list[str] = []
    ids = [p["id"] for p in json.loads(PROPOSALS.read_text(encoding="utf-8"))["proposals"]]
    for k in doc:
        if k not in FILE_KEYS:
            out.append(f"{label}: unknown key {k}")
    if bool(doc.get("test_fixture")) != fixture:
        out.append(f"{label}: test_fixture must be {'true' if fixture else 'absent'}")
    by = doc.get("by_proposal") or {}
    for k in by:
        if k not in ids:
            out.append(f"{label}: unknown proposal id {k}")
    for i in ids:
        if i not in by:
            out.append(f"{label}: missing proposal id {i} (use an empty list)")
    seen = set()
    shown = 0
    for pid, entries in by.items():
        for e in entries:
            where = f"{label} {pid} {e.get('id', '?')}"
            for k in e:
                if k not in ENTRY_KEYS:
                    out.append(f"{where}: unknown key {k}")
            if not e.get("id") or e["id"] in seen:
                out.append(f"{where}: missing or duplicate id")
            seen.add(e.get("id"))
            if not isinstance(e.get("year"), int) or not 1990 <= e["year"] <= 2027:
                out.append(f"{where}: year must be an integer session year")
            if not (e.get("author") or e.get("organization")):
                out.append(f"{where}: needs author or organization")
            if not e.get("position_stated"):
                out.append(f"{where}: needs position_stated (as stated in the testimony)")
            v = e.get("verification")
            if v not in ("verified", "needs_verification"):
                out.append(f"{where}: verification must be verified or needs_verification")
            if not fixture and v != "verified":
                out.append(f"{where}: unverified entries must stay outside the public data file")
            if e.get("date") and not ISO.match(e["date"]):
                out.append(f"{where}: date is not YYYY-MM-DD")
            if v == "verified":
                url = e.get("cga_url") or ""
                if not (CGA.match(url) or (fixture and url.startswith("#test-fixture"))):
                    out.append(f"{where}: a verified entry needs an https cga.ct.gov cga_url")
                if not ISO.match(e.get("verified_date") or ""):
                    out.append(f"{where}: a verified entry needs verified_date")
                shown += 1
    doc["_shown"] = shown
    return out


def main() -> int:
    failed = False
    for path, fixture in ((PUBLIC, False), (FIXTURE, True)):
        if not path.exists():
            if not fixture:
                print(f"{path.name}: missing")
                failed = True
            continue
        doc = json.loads(path.read_text(encoding="utf-8"))
        found = problems(doc, path.name, fixture)
        if found:
            failed = True
            print(f"{path.name}: {len(found)} problems")
            for p in found:
                print(" -", p)
        else:
            total = sum(len(v) for v in doc["by_proposal"].values())
            print(f"{path.name}: OK, {total} entries, {doc['_shown']} verified and shown")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
