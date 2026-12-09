"""Weekly check for the 2027 proposals workspace. Rerun after each weekly LTCOP list or CGA update.

What it does (offline by default; nothing is synced automatically):
1. Lists each proposal with its stored status and the status its verified bill links imply,
   and flags any mismatch so you update `status` and add a `history` entry.
2. Flags stale entries: proposals and bills whose last_verified is older than --stale-days (default 7).
3. Compares against the last committed version (git HEAD) and lists substantive changes:
   status changes, bills linked or unlinked, latest actions, and any shrinking of action_history or
   proposal history (history must only grow).
4. Lists every claim still marked needs_verification or verified_unofficial, so facts can be confirmed
   one at a time.
5. Checks link format; with --check-links it also requests each https link and reports failures
   (needs network access; run it on a machine that can reach cga.ct.gov).

Facts only: this script reads the public data files only. Verified facts (current law, bill history,
statuses, dates, links) are updated on their own.

Usage:
  python scripts/ct_proposals_weekly_check.py [--stale-days 7] [--check-links] [--fixture] [--today YYYY-MM-DD]
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import urllib.request
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROPOSALS = "data/ct_ltcop_proposals_2027.json"
SESSION = "data/ct_ltcop_bill_tracker_2027.json"
FIXTURE = "_dev/fixtures/ct_ltcop_bill_tracker_2027.test_fixture.json"


def read(rel: str):
    return json.loads((ROOT / rel).read_text(encoding="utf-8"))


def committed(rel: str):
    try:
        out = subprocess.run(["git", "show", f"HEAD:{rel}"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
        return json.loads(out)
    except (subprocess.CalledProcessError, OSError, ValueError):
        return None


def links_by_proposal(session: dict) -> dict:
    m: dict = {}
    for b in session.get("bills", []):
        for p in b.get("proposals", []) or []:
            m.setdefault(p["id"], []).append((b, p))
    return m


def implied(p: dict, links: list) -> str:
    if p["status"] != "no_bill" or not links:
        return p["status"]
    return "bill_filed" if any(x[1]["relation"] in ("whole", "partial") for x in links) else "in_substitute"


def all_urls(d: dict, s: dict) -> set:
    urls = set()

    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if isinstance(v, str) and (k.endswith("url") or k == "url") and v.startswith("https://"):
                    urls.add(v)
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(d)
    walk(s)
    return urls


def check_url(u: str) -> str | None:
    try:
        req = urllib.request.Request(u, method="GET", headers={"User-Agent": "ct-ltc-research-linkcheck"})
        with urllib.request.urlopen(req, timeout=20) as r:
            return None if r.status < 400 else f"HTTP {r.status}"
    except Exception as e:  # noqa: BLE001 - report every failure
        return str(e)[:120]


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--stale-days", type=int, default=7)
    ap.add_argument("--check-links", action="store_true")
    ap.add_argument("--fixture", action="store_true", help="use the labeled test fixture instead of the real 2027 file")
    ap.add_argument("--today")
    a = ap.parse_args(argv)
    today = date.fromisoformat(a.today) if a.today else date.today()
    srel = FIXTURE if a.fixture else SESSION
    d, s = read(PROPOSALS), read(srel)
    prev_d, prev_s = committed(PROPOSALS), committed(srel)
    by = links_by_proposal(s)
    flags = 0
    print(f"# 2027 proposals weekly check ({today.isoformat()})")
    if s.get("test_fixture"):
        print("\n**TEST FIXTURE MODE: bills below are not real.**")
    print("\n## Status")
    for p in d["proposals"]:
        links = by.get(p["id"], [])
        imp = implied(p, links)
        bills = ", ".join(f"{b['bill']} ({x['relation']})" for b, x in links) or "no bill identified"
        mark = ""
        if imp != p["status"]:
            mark = f"  <- UPDATE status to '{imp}' and add a history entry"
            flags += 1
        print(f"- {p['number']} {p['title']}: {p['status']}; {bills}{mark}")
    print(f"\n## Stale (last verified more than {a.stale_days} days ago)")
    stale = [f"- {p['number']} last verified {p['last_verified']}" for p in d["proposals"]
             if (today - date.fromisoformat(p["last_verified"])).days > a.stale_days]
    stale += [f"- {b['bill']} last verified {b.get('last_verified') or 'never'}" for b in s.get("bills", [])
              if not b.get("last_verified") or (today - date.fromisoformat(b["last_verified"])).days > a.stale_days]
    print("\n".join(stale) if stale else "- none")
    flags += len(stale)
    print("\n## Changes since the last commit")
    changes = []
    if prev_d:
        old = {p["id"]: p for p in prev_d["proposals"]}
        for p in d["proposals"]:
            o = old.get(p["id"])
            if not o:
                changes.append(f"- {p['number']}: new proposal")
                continue
            if o["status"] != p["status"]:
                changes.append(f"- {p['number']}: status {o['status']} -> {p['status']}")
            if len(p.get("history", [])) < len(o.get("history", [])):
                changes.append(f"- {p['number']}: HISTORY SHRANK (entries must never be removed)")
                flags += 1
            if o["crosswalk"]["level"] != p["crosswalk"]["level"]:
                changes.append(f"- {p['number']}: coverage {o['crosswalk']['level']} -> {p['crosswalk']['level']}")
    if prev_s:
        old_b = {b["id"]: b for b in prev_s.get("bills", [])}
        for b in s.get("bills", []):
            o = old_b.get(b["id"])
            if not o:
                changes.append(f"- {b['bill']}: newly listed")
                continue
            if o.get("latest_action") != b.get("latest_action"):
                changes.append(f"- {b['bill']}: latest action '{o.get('latest_action')}' -> '{b.get('latest_action')}'")
            if o.get("status") != b.get("status"):
                changes.append(f"- {b['bill']}: status {o.get('status')} -> {b.get('status')}")
            ol, nl = {x['id'] for x in o.get('proposals', []) or []}, {x['id'] for x in b.get('proposals', []) or []}
            if ol != nl:
                changes.append(f"- {b['bill']}: proposals {sorted(ol)} -> {sorted(nl)}")
            if len(b.get("action_history", []) or []) < len(o.get("action_history", []) or []):
                changes.append(f"- {b['bill']}: ACTION HISTORY SHRANK (keep every recorded action)")
                flags += 1
        for bid in set(old_b) - {b["id"] for b in s.get("bills", [])}:
            changes.append(f"- {old_b[bid]['bill']}: REMOVED from the file (move it, do not delete history)")
            flags += 1
    print("\n".join(changes) if changes else "- none")
    print("\n## Claims to verify")
    pending = []
    for p in d["proposals"]:
        for e in p.get("current_law", []) + p.get("federal", []) + p.get("ct_history", []):
            if e.get("verification") in ("needs_verification", "verified_unofficial"):
                pending.append(f"- {p['number']} [{e['verification']}] {(e.get('citation') or e.get('text'))[:90]}")
    print("\n".join(pending) if pending else "- none")
    print("\n## Links")
    urls = sorted(all_urls(d, s))
    print(f"- {len(urls)} https links in the proposals and session files.")
    if a.check_links:
        bad = [(u, e) for u in urls if (e := check_url(u))]
        for u, e in bad:
            print(f"- BROKEN {u}: {e}")
        flags += len(bad)
        if not bad:
            print("- all links answered")
    else:
        print("- not requested (run with --check-links on a machine with network access)")
    print(f"\n{flags} item(s) need attention.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
