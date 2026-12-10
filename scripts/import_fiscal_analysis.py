"""Import OFA/OLR document leads into the local review file, and promote checked entries to the public file.

  import  LEDGER [LEDGER ...]   Read ledgers (our JSON format, or an external evidence-ledger JSON or CSV).
                                Fiscal and OLR documents become *unverified leads* in
                                _local-review/fiscal_analysis_leads.json (git-excluded, never published).
                                Dedupe is by (url, bill_version) per topic; an entry already in the public
                                file (verified) is never touched or overwritten. Prints a review list.
  promote LEAD_ID PATCH.json    After the document has been opened and checked, merge the reviewed fields
                                from PATCH.json (findings, figures, pinpoint, doc_date, bill_version, ...)
                                into the lead, mark it verified with verified_on, validate it, and move it
                                to data/fiscal_legislative_analysis_by_proposal.json. Refuses if the same
                                (url, bill_version) is already verified for that topic.

Usage: python scripts/import_fiscal_analysis.py import ledger.json [...]
       python scripts/import_fiscal_analysis.py promote LEAD_ID patch.json
"""
from __future__ import annotations

import csv
import json
import re
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import validate_ct_fiscal_analysis as V  # noqa: E402

FISCAL_URL = re.compile(r"cga\.ct\.gov/\d{4}/(FN|BA|SUM|rpt|FC)/pdf/", re.I)


def norm_url(u: str) -> str:
    u = (u or "").strip().split("#")[0].replace(" ", "%20")
    return re.sub(r"^https?://(prdext\d\.|www\.)?cga\.ct\.gov", "https://www.cga.ct.gov", u)


def norm_pid(k: str) -> str:
    k = str(k).strip()
    return k if k.startswith("p27-") else "p27-" + k.replace(".", "-")


def guess_type(u: str) -> str:
    up = u.upper()
    if "/FN/" in up or "/FC/" in up:
        return "OFA fiscal note"
    if "/BA/" in up:
        return "OLR bill analysis"
    if "/SUM/" in up:
        return "OLR public act summary"
    return "OLR report"


def guess_version(u: str) -> str:
    m = re.search(r"-R0[01](\d{4})-", u)
    if m:
        return f"File No. {int(m.group(1))}"
    m = re.search(r"LCO0?(\d+)", u)
    return f"LCO {m.group(1)}" if m else "version to confirm"


def read_ledger(path: Path) -> list[tuple[str, dict]]:
    """Return (proposal_id, record) pairs from our format or an external evidence ledger (JSON or CSV)."""
    if path.suffix.lower() == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as fh:
            return [(norm_pid(r["proposal_id"]), r) for r in csv.DictReader(fh)]
    data = json.loads(path.read_text(encoding="utf-8"))
    if "by_proposal" in data:
        return [(norm_pid(k), r) for k, v in data["by_proposal"].items() for r in v]
    return [(norm_pid(k), r) for k, v in data.items() if isinstance(v, dict) for r in v.get("sources", [])]


def to_lead(pid: str, r: dict, source: str) -> dict | None:
    url = norm_url(r.get("url") or r.get("official_url") or "")
    if not FISCAL_URL.search(url):
        return None
    year = r.get("year") or int(re.search(r"/(\d{4})/", url).group(1))
    bill = r.get("bill")
    if not bill:
        m = re.search(r"(HB|SB)-0*(\d+)", url)
        bill = f"{m.group(1)} {m.group(2)}" if m else None
    lead = {
        "id": r.get("id") or f"{pid}-lead-{re.sub(r'[^a-z0-9]+', '-', url.rsplit('/', 1)[-1].lower()).strip('-')}",
        "doc_type": r.get("doc_type") if r.get("doc_type") in V.DOC_TYPES else guess_type(url),
        "year": int(year), "bill": bill, "bill_version": r.get("bill_version") or guess_version(url),
        "doc_date": r.get("doc_date") or "", "title": r.get("title") or "", "url": url,
        "findings": "", "figures": [], "pinpoint": r.get("pinpoint") or "",
        "verification": "needs_verification", "verified_on": "",
        "lead_claim": r.get("findings") or r.get("claim_supported") or "", "lead_source": source,
    }
    return lead


def doc_key(e: dict) -> tuple[str, str]:
    """Same document = same URL and the same version token (File No./LCO from the URL when present)."""
    tok = guess_version(e["url"])
    return (e["url"], tok if tok != "version to confirm" else e.get("bill_version", ""))


def load(path: Path, empty: dict) -> dict:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else empty


def save(path: Path, doc: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def cmd_import(paths: list[str]) -> int:
    pub = load(V.PUBLIC, {})
    leads = load(V.LEADS, {"note": "Local review only; never published.", "by_proposal": {}})
    added, skipped = [], []
    for p in paths:
        for pid, r in read_ledger(Path(p)):
            lead = to_lead(pid, r, Path(p).name)
            if not lead:
                continue
            key = doc_key(lead)
            verified = {doc_key(e) for e in pub.get("by_proposal", {}).get(pid, [])}
            pending = {doc_key(e) for e in leads["by_proposal"].get(pid, [])}
            if key in verified:
                skipped.append((pid, lead["url"], "already verified (left unchanged)"))
                continue
            if key in pending:
                skipped.append((pid, lead["url"], "duplicate lead"))
                continue
            leads["by_proposal"].setdefault(pid, []).append(lead)
            added.append((pid, lead))
    save(V.LEADS, leads)
    print(f"Imported {len(added)} new leads (unverified) into {V.LEADS.relative_to(V.ROOT)}; skipped {len(skipped)}.")
    print("Review list (open each document on cga.ct.gov before promoting):")
    for pid, lead in added:
        print(f" - {pid} {lead['id']}: {lead['doc_type']}, {lead['bill'] or 'report'} {lead['bill_version']} -> {lead['url']}")
    for pid, url, why in skipped:
        print(f" - skipped {pid} {url}: {why}")
    return 0


def cmd_promote(lead_id: str, patch_path: str) -> int:
    pub = load(V.PUBLIC, {})
    leads = load(V.LEADS, {"by_proposal": {}})
    patch = json.loads(Path(patch_path).read_text(encoding="utf-8"))
    for pid, entries in leads["by_proposal"].items():
        for i, lead in enumerate(entries):
            if lead["id"] != lead_id:
                continue
            entry = {k: v for k, v in {**lead, **patch}.items() if k in V.ENTRY_KEYS}
            entry["verification"] = "verified"
            entry["verified_on"] = patch.get("verified_on") or date.today().isoformat()
            entry["id"] = patch.get("id") or lead_id.replace("-lead-", "-")
            if doc_key(entry) in {doc_key(e) for e in pub["by_proposal"][pid]}:
                print(f"refused: {entry['url']} {entry['bill_version']} is already verified for {pid}")
                return 1
            errs = V.entry_problems(entry, f"{pid} {entry['id']}", True)
            if errs:
                print("refused: " + "; ".join(errs))
                return 1
            pub["by_proposal"][pid].append(entry)
            del entries[i]
            pub["last_updated"] = entry["verified_on"]
            save(V.PUBLIC, pub)
            save(V.LEADS, leads)
            print(f"promoted {entry['id']} to {V.PUBLIC.relative_to(V.ROOT)} as verified")
            return 0
    print(f"no lead {lead_id}")
    return 1


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "import":
        sys.exit(cmd_import(sys.argv[2:]))
    if len(sys.argv) == 4 and sys.argv[1] == "promote":
        sys.exit(cmd_promote(sys.argv[2], sys.argv[3]))
    print(__doc__)
    sys.exit(2)
