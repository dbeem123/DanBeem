"""Validate data/research_evidence_by_proposal.json ("Data and research" on the 2027 research pages).

Rules (fail closed):
- all 16 proposal ids present (empty lists allowed); no unknown keys; ids unique;
- every public entry is verified, with source_type from the allowed list, publisher, title, period, finding,
  an https url, a pinpoint and an ISO verified_on date;
- caveats are required (a non-empty list of non-empty strings);
- a denominator is required whenever a value is shown or the finding states a percentage;
- advocacy analyses must say so in the publisher and in a caveat (attribution to the organization, not CMS);
- quotes in findings are 15 words or fewer;
- the public file never names the facility-level cost-report examples kept for private review.
Unverified leads belong in the local, untracked _local-review/research_evidence_leads.json, never in the public file.

Usage: python scripts/validate_ct_research_evidence.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "data" / "research_evidence_by_proposal.json"
PROPOSALS = ROOT / "data" / "ct_ltcop_proposals_2027.json"
LEADS = ROOT / "_local-review" / "research_evidence_leads.json"
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SOURCE_TYPES = {"agency data", "agency report", "federal dataset", "peer-reviewed study", "advocacy analysis"}
FILE_KEYS = {"schema_version", "last_updated", "note", "fields", "by_proposal"}
ENTRY_KEYS = {"id", "source_type", "publisher", "title", "period", "value", "denominator", "finding", "caveats", "url",
              "pinpoint", "method", "verification", "verified_on"}
REQUIRED = ("id", "publisher", "title", "period", "finding", "pinpoint")
# Facility-level examples and reconciliation questions are private research notes, never public text.
PRIVATE_TERMS = re.compile(r"(?i)aaron manor|april time|ryders|299,?284|256,?907|42,?377")


def entry_problems(e: dict, where: str) -> list[str]:
    out = []
    for k in e:
        if k not in ENTRY_KEYS:
            out.append(f"{where}: unknown key {k}")
    if e.get("source_type") not in SOURCE_TYPES:
        out.append(f"{where}: source_type must be one of {sorted(SOURCE_TYPES)}")
    for k in REQUIRED:
        if not (isinstance(e.get(k), str) and e[k].strip()):
            out.append(f"{where}: {k} is required")
    cav = e.get("caveats")
    if not (isinstance(cav, list) and cav and all(isinstance(c, str) and c.strip() for c in cav)):
        out.append(f"{where}: caveats are required (non-empty list)")
        cav = []
    shows_number = e.get("value") not in (None, "") or "%" in (e.get("finding") or "")
    if shows_number and not (isinstance(e.get("denominator"), str) and e["denominator"].strip()):
        out.append(f"{where}: a denominator is required when a value or percentage is shown")
    if not re.match(r"^https://[^\s]+$", e.get("url") or ""):
        out.append(f"{where}: url must be https")
    if e.get("source_type") == "advocacy analysis":
        if "advocacy" not in (e.get("publisher") or "").lower():
            out.append(f"{where}: advocacy analyses must be labeled as such in publisher")
        if not any("advocacy" in c.lower() for c in cav):
            out.append(f"{where}: advocacy analyses need a caveat naming the organization as an advocacy organization")
    for q in re.findall(r'"([^"]+)"', e.get("finding") or ""):
        if len(q.split()) > 15:
            out.append(f"{where}: quote over 15 words")
    if e.get("verification") != "verified":
        out.append(f"{where}: only verified entries may be in the public file (leads go to {LEADS.relative_to(ROOT)})")
    if not ISO.match(e.get("verified_on") or ""):
        out.append(f"{where}: verified_on must be YYYY-MM-DD")
    if PRIVATE_TERMS.search(json.dumps(e)):
        out.append(f"{where}: names a private facility-level example")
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
    seen = set()
    for pid, entries in by.items():
        if pid not in ids:
            out.append(f"unknown proposal id {pid}")
        for e in entries:
            where = f"{pid} {e.get('id', '?')}"
            out += entry_problems(e, where)
            if e.get("id") in seen:
                out.append(f"{where}: duplicate id")
            seen.add(e.get("id"))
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
