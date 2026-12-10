"""Validate data/fiscal_legislative_analysis_by_proposal.json (OFA and OLR documents by 2027 research topic).

Rules (fail closed):
- all 16 proposal ids present (empty lists allowed); no unknown keys;
- every entry in the public file is verified: doc_type from the allowed list, a direct https cga.ct.gov PDF url,
  bill_version, ISO doc_date and verified_on, findings, pinpoint; quotes in findings are 15 words or fewer;
- figures carry amount, fiscal_year and a level of state, municipal, facility or none;
- (url, bill_version) pairs are unique within a topic.
Unverified leads belong in the local, untracked _local-review/fiscal_analysis_leads.json, never in the public file.

Usage: python scripts/validate_ct_fiscal_analysis.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "data" / "fiscal_legislative_analysis_by_proposal.json"
PROPOSALS = ROOT / "data" / "ct_ltcop_proposals_2027.json"
LEADS = ROOT / "_local-review" / "fiscal_analysis_leads.json"
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
CGA_PDF = re.compile(r"^https://(www\.)?cga\.ct\.gov/\d{4}/(FN|BA|SUM|rpt|FC|ba|fn|sum)/pdf/[^?#\s]+\.pdf$", re.I)
DOC_TYPES = {"OFA fiscal note", "OFA bill analysis", "OLR bill analysis", "OLR public act summary", "OLR report"}
LEVELS = {"state", "municipal", "facility", "none"}
FILE_KEYS = {"schema_version", "last_updated", "note", "fields", "by_proposal"}
ENTRY_KEYS = {"id", "doc_type", "year", "bill", "bill_version", "doc_date", "title", "url", "findings", "figures",
              "pinpoint", "verification", "verified_on"}
FIG_KEYS = {"amount", "fiscal_year", "level", "detail"}


def entry_problems(e: dict, where: str, public: bool) -> list[str]:
    out = []
    for k in e:
        if k not in ENTRY_KEYS:
            out.append(f"{where}: unknown key {k}")
    if e.get("doc_type") not in DOC_TYPES:
        out.append(f"{where}: doc_type must be one of {sorted(DOC_TYPES)}")
    if not isinstance(e.get("year"), int):
        out.append(f"{where}: year must be an integer")
    if e.get("doc_type") != "OLR report" and not e.get("bill"):
        out.append(f"{where}: bill is required except for OLR reports")
    for k in ("id", "bill_version", "title", "findings", "pinpoint"):
        if not e.get(k):
            out.append(f"{where}: {k} is required")
    if e.get("doc_date") is None and e.get("doc_type") == "OLR public act summary":
        pass  # OLR public act summaries carry no date on the document
    elif not ISO.match(e.get("doc_date") or ""):
        out.append(f"{where}: doc_date must be YYYY-MM-DD (null allowed only for undated OLR public act summaries)")
    if not CGA_PDF.match(e.get("url") or ""):
        out.append(f"{where}: url must be a direct https cga.ct.gov PDF")
    for q in re.findall(r'"([^"]+)"', e.get("findings") or ""):
        if len(q.split()) > 15:
            out.append(f"{where}: quote over 15 words")
    for f in e.get("figures") or []:
        if set(f) - FIG_KEYS or not f.get("amount") or not f.get("fiscal_year") or f.get("level") not in LEVELS:
            out.append(f"{where}: figure needs amount, fiscal_year and level in {sorted(LEVELS)}")
    if public:
        if e.get("verification") != "verified":
            out.append(f"{where}: only verified entries may be in the public file (leads go to {LEADS.relative_to(ROOT)})")
        if not ISO.match(e.get("verified_on") or ""):
            out.append(f"{where}: verified_on must be YYYY-MM-DD")
    return out


def problems(doc: dict) -> list[str]:
    out = []
    ids = [p["id"] for p in json.loads(PROPOSALS.read_text(encoding="utf-8"))["proposals"]]
    for k in doc:
        if k not in FILE_KEYS:
            out.append(f"file: unknown key {k}")
    by = doc.get("by_proposal") or {}
    for i in ids:
        if i not in by:
            out.append(f"missing proposal id {i} (use an empty list)")
    seen_ids = set()
    for pid, entries in by.items():
        if pid not in ids:
            out.append(f"unknown proposal id {pid}")
        pairs = set()
        for e in entries:
            where = f"{pid} {e.get('id', '?')}"
            out += entry_problems(e, where, True)
            if e.get("id") in seen_ids:
                out.append(f"{where}: duplicate id")
            seen_ids.add(e.get("id"))
            key = (e.get("url"), e.get("bill_version"))
            if key in pairs:
                out.append(f"{where}: duplicate url and bill_version in this topic")
            pairs.add(key)
    return out


def main() -> int:
    doc = json.loads(PUBLIC.read_text(encoding="utf-8"))
    found = problems(doc)
    if found:
        print(f"{PUBLIC.name}: {len(found)} problems")
        for p in found:
            print(" -", p)
        return 1
    n = sum(len(v) for v in doc["by_proposal"].values())
    topics = sum(1 for v in doc["by_proposal"].values() if v)
    print(f"{PUBLIC.name}: OK, {n} verified entries across {topics} topics")
    return 0


if __name__ == "__main__":
    sys.exit(main())
