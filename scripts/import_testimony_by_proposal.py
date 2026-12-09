"""Import a research file of past testimony into data/testimony_by_proposal.json.

Accepts a JSON file kept outside the repository, keyed by proposal: either {"1.1": [...], ...},
{"p27-1-1": [...], ...} or {"by_proposal": {...}}. Common field names are mapped
(url/link -> cga_url, position -> position_stated, org -> organization, testifier/name -> author).

Every imported entry starts as 'needs_verification' unless the input marks it verified AND it has an https
cga.ct.gov link, a date or year, and an author or organization. Only explicitly reviewed entries whose official testimony PDF opens are exported; private notes are never exported.
Existing entries with the same id are replaced; others are kept (history is not deleted).

Dry run by default (prints what would change). Add --write to save, then run
python scripts/validate_ct_testimony_by_proposal.py.

Usage: python scripts/import_testimony_by_proposal.py <research.json> [--write] [--verified-date YYYY-MM-DD]
"""
from __future__ import annotations

import argparse
from copy import deepcopy
import hashlib
import json
import re
import sys
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from validate_ct_testimony_by_proposal import problems

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "testimony_by_proposal.json"
CGA = re.compile(r"^https://([a-z0-9-]+\.)?cga\.ct\.gov/")
MAP = {"url": "cga_url", "link": "cga_url", "testimony_url": "cga_url", "position": "position_stated", "stance": "position_stated",
       "org": "organization", "testifier": "author", "name": "author", "session": "year", "hearing_date": "date"}
KEEP = {"id", "year", "bill", "bill_title", "committee", "author", "organization", "position_stated", "date", "cga_url",
        "verification", "verified_date", "filed_under"}


def norm_key(k: str) -> str:
    k = k.strip()
    if re.fullmatch(r"\d\.\d", k):
        return "p27-" + k.replace(".", "-")
    return k


def norm_entry(raw: dict, pid: str, vdate: str) -> dict:
    e = {MAP.get(k, k): v for k, v in raw.items()}
    e = {k: v for k, v in e.items() if k in KEEP}
    if isinstance(e.get("year"), str) and e["year"].isdigit():
        e["year"] = int(e["year"])
    if not e.get("year") and isinstance(e.get("date"), str) and e["date"][:4].isdigit():
        e["year"] = int(e["date"][:4])
    url = e.get("cga_url") or ""
    claims_verified = str(raw.get("verification", raw.get("verified", ""))).lower() in ("verified", "true", "yes")
    ok = claims_verified and CGA.match(url) and e.get("year") and (e.get("author") or e.get("organization")) and e.get("position_stated")
    e["verification"] = "verified" if ok else "needs_verification"
    e["verified_date"] = (raw.get("verified_date") or vdate) if ok else None
    if not e.get("id"):
        e["id"] = pid + "-" + hashlib.sha1(json.dumps([url, e.get("author"), e.get("bill"), e.get("year")], sort_keys=True).encode()).hexdigest()[:10]
    return e


def official_pdf(url: str) -> bool:
    if not isinstance(url, str) or not CGA.match(url):
        return False
    return bool(re.fullmatch(r"/(?:[^/]+/)*tmy/(?:[^/]+/)*[^/]+[.]pdf", urlsplit(url).path, re.I))


class OfficialRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not official_pdf(newurl):
            raise ValueError("Redirect outside official testimony PDFs")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def reachable_pdf(url: str) -> bool:
    if not official_pdf(url):
        return False
    try:
        req = Request(url, headers={"User-Agent": "CT legislative tracker", "Range": "bytes=0-4"})
        with build_opener(OfficialRedirects()).open(req, timeout=12) as response:
            return official_pdf(response.geturl()) and response.read(5) == b"%PDF-"
    except (OSError, ValueError):
        return False


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("source")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--verified-date", default=date.today().isoformat())
    a = ap.parse_args(argv)
    source = Path(a.source).resolve()
    if source.is_relative_to(ROOT):
        ap.error("keep the research input outside the public checkout")
    src = json.loads(source.read_text(encoding="utf-8"))
    src = src.get("by_proposal", src)
    doc = json.loads(OUT.read_text(encoding="utf-8"))
    known = set(doc["by_proposal"])
    changes = 0
    for k, entries in src.items():
        pid = norm_key(k)
        if pid not in known:
            print(f"skip: unknown proposal key {k}")
            continue
        current = {e["id"]: e for e in doc["by_proposal"][pid]}
        for raw in entries if isinstance(entries, list) else []:
            e = norm_entry(raw, pid, a.verified_date)
            if raw.get("verification") != "verified" or e["verification"] != "verified" or not raw.get("verified_date"):
                continue
            try:
                date.fromisoformat(raw["verified_date"])
            except (TypeError, ValueError):
                continue
            if not reachable_pdf(e["cga_url"]):
                print("A reviewed link did not return an official testimony PDF; no file was written.", file=sys.stderr)
                return 1
            tag = "~" if e["id"] in current else "+"
            current[e["id"]] = e
            changes += 1
            print(f"{tag} {pid} {e['id']} [{e['verification']}] {e.get('year')} {e.get('bill') or ''} {e.get('author') or e.get('organization') or ''}")
        doc["by_proposal"][pid] = list(current.values())
    issues = problems(deepcopy(doc), OUT.name, False)
    if issues:
        print('The candidate failed validation; no file was written.', file=sys.stderr)
        return 1
    if a.write and changes:
        doc["last_updated"] = date.today().isoformat()
        OUT.write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"wrote {OUT.relative_to(ROOT)}; now run python scripts/validate_ct_testimony_by_proposal.py")
    else:
        print(f"{changes} entries; dry run (add --write to save)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
