"""Validate the 2027 proposals workspace (data/ct_ltcop_proposals_2027.json) and its bill links.

Checks (fail closed):
- exactly the expected proposal numbers 1.1 ... 7.4 (16), stable ids p27-<n>-<m>, no duplicates;
- only known keys (no draft, private, position or internal keys);
- every crosswalk ref, thread, watch item, topic, stat key, act or bill and law-page authority resolves;
- see_also links are two-way;
- status is a known proposal status; "no_bill" never carries bills;
- bills linked from the 2027 session file (bills[].proposals) point at known proposals with a
  known relation, and never come from a file marked test_fixture;
- the labeled test fixture is marked test_fixture, uses TEST bill numbers and never real CGA links;
- sources are https (or site-relative), dates are YYYY-MM-DD;
- the local review folder (_local-review/) is not tracked by git.

Usage: python scripts/validate_ct_proposals_2027.py
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
PROPOSALS = DATA / "ct_ltcop_proposals_2027.json"
SESSION = DATA / "ct_ltcop_bill_tracker_2027.json"
FIXTURE = ROOT / "_dev" / "fixtures" / "ct_ltcop_bill_tracker_2027.test_fixture.json"
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}$")
EXPECTED = ["1.1", "1.2", "2.1", "2.2", "3.1", "4.1", "4.2", "5.1", "5.2", "6.1", "6.2", "6.3", "7.1", "7.2", "7.3", "7.4"]
FILE_KEYS = {"schema_version", "last_updated", "label", "disclaimer", "method", "proposal_statuses", "bill_relations", "settings", "areas",
             "verification_levels", "session_note", "proposals"}
VERIFICATION = {"verified", "verified_unofficial", "needs_verification"}
OQ_KINDS = {"research", "implementation", "verification"}
OUTCOMES = {"enacted", "not_enacted", "background"}
PROPOSAL_KEYS = {"id", "number", "area", "settings", "title", "question", "affects", "committees_recent", "topics", "threads", "watch",
                 "stat_keys", "crosswalk", "see_also", "summary", "current_law", "federal", "ct_history", "open_questions",
                 "competing_views", "reading", "status", "bills", "last_verified", "history",
                 "problem", "filing_check"}
FORBIDDEN_PREFIXES = ("draft", "private", "internal", "confidential", "position", "approval", "recommend", "model")
REF_KINDS = {"thread", "watch", "topic", "act", "bill", "law", "tool"}


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def walk_keys(obj, where, out):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k.lower().startswith(FORBIDDEN_PREFIXES):
                out.append(f"{where}: forbidden key '{k}'")
            walk_keys(v, f"{where}.{k}", out)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            walk_keys(v, f"{where}[{i}]", out)


def url_ok(u: str) -> bool:
    return isinstance(u, str) and (u.startswith("https://") or u.startswith("/"))


def check_session_links(data: dict, ids: set, relations: set, out: list, label: str, fixture: bool) -> None:
    if fixture and data.get("test_fixture") is not True:
        out.append(f"{label}: fixture file must be marked test_fixture: true")
    if not fixture and data.get("test_fixture"):
        out.append(f"{label}: the real session file must never be marked test_fixture")
    for b in data.get("bills", []):
        where = f"{label} {b.get('bill', '?')}"
        if fixture:
            if not str(b.get("bill", "")).startswith("TEST") or b.get("test_fixture") is not True:
                out.append(f"{where}: fixture bills need a TEST number and test_fixture: true")
            for k in ("bill_status_url", "testimony_url", "olr_url", "ofa_url"):
                if b.get(k) and "cga.ct.gov" in b[k]:
                    out.append(f"{where}: fixture must not link real CGA pages ({k})")
        elif b.get("test_fixture"):
            out.append(f"{where}: test fixture bill in the real session file")
        for p in b.get("proposals", []) or []:
            if p.get("id") not in ids:
                out.append(f"{where}: unknown proposal {p.get('id')}")
            if p.get("relation") not in relations:
                out.append(f"{where}: unknown relation {p.get('relation')}")
        for k in ("latest_action_date", "last_verified"):
            if b.get(k) and not ISO.match(b[k]):
                out.append(f"{where}: {k} is not YYYY-MM-DD")
        nd = b.get("next_deadline")
        if nd and (not ISO.match(nd.get("date", "")) or not nd.get("what")):
            out.append(f"{where}: next_deadline needs date and what")
        for a in b.get("action_history", []) or []:
            if not ISO.match(a.get("date", "")) or not a.get("action"):
                out.append(f"{where}: action_history entries need date and action")


def problems() -> list[str]:
    out: list[str] = []
    d = load(PROPOSALS)
    tracker = load(DATA / "ct_ltcop_legislative_tracker.json")
    threads = {t["id"] for t in load(DATA / "ct_ltcop_legislative_threads.json")["threads"]}
    acts = {a["id"] for a in load(DATA / "ct_ltcop_act_reference.json")["acts"]}
    stats = {s["key"] for s in load(DATA / "ct_legislative_research_stats.json")["stats"]}
    auth = {a["id"] for a in load(DATA / "ct_ltc_authorities.json")["authorities"]}
    topics = {t["id"] for t in tracker["topics"]}
    watch = {b["id"] for b in tracker["bills_current"]}
    bills = {b["id"] for b in tracker["bills_past"]} | acts
    for k in d:
        if k not in FILE_KEYS:
            out.append(f"file: unknown key {k}")
    walk_keys(d, "file", out)
    statuses = {s["id"] for s in d["proposal_statuses"]}
    relations = {r["id"] for r in d["bill_relations"]}
    levels = {l["id"] for l in d["method"]["crosswalk_levels"]}
    settings = {s["id"] for s in d["settings"]}
    areas = {a["id"] for a in d["areas"]}
    props = d["proposals"]
    numbers = [p.get("number") for p in props]
    if numbers != EXPECTED:
        out.append(f"proposals must be exactly {EXPECTED} in order; found {numbers}")
    ids = set()
    by_id = {}
    for p in props:
        where = p.get("id", "?")
        for k in p:
            if k not in PROPOSAL_KEYS:
                out.append(f"{where}: unknown key {k}")
        if p.get("id") != "p27-" + str(p.get("number", "")).replace(".", "-"):
            out.append(f"{where}: id must be p27-<n>-<m> matching number")
        if p["id"] in ids:
            out.append(f"{where}: duplicate id")
        ids.add(p["id"])
        by_id[p["id"]] = p
        if p.get("area") not in areas:
            out.append(f"{where}: unknown area")
        if not p.get("settings") or any(s not in settings for s in p["settings"]):
            out.append(f"{where}: unknown or empty settings")
        for f in ("title", "question", "affects"):
            if not p.get(f):
                out.append(f"{where}: missing {f}")
        if p.get("status") not in statuses:
            out.append(f"{where}: unknown status {p.get('status')}")
        if p.get("status") == "no_bill" and p.get("bills"):
            out.append(f"{where}: status no_bill but bills listed")
        if not ISO.match(p.get("last_verified", "")):
            out.append(f"{where}: last_verified is not YYYY-MM-DD")
        cw = p.get("crosswalk", {})
        if cw.get("level") not in levels or not cw.get("note"):
            out.append(f"{where}: crosswalk needs a known level and a note")
        for r in cw.get("refs", []):
            kind, ref = r.get("kind"), r.get("ref")
            ok = {"thread": ref in threads, "watch": ref in watch, "topic": ref in topics, "act": ref in bills,
                  "bill": ref in bills, "law": ref in auth, "tool": isinstance(ref, str) and ref.startswith("/")}.get(kind, False)
            if kind not in REF_KINDS or not ok:
                out.append(f"{where}: crosswalk ref does not resolve: {kind}:{ref}")
        if cw.get("level") in ("close", "related") and not any(r["kind"] in ("thread", "watch", "topic", "act", "bill", "tool") for r in cw.get("refs", [])):
            out.append(f"{where}: {cw.get('level')} coverage needs a non-law reference")
        for t in p.get("topics", []):
            if t not in topics:
                out.append(f"{where}: unknown topic {t}")
        for t in p.get("threads", []):
            if t not in threads:
                out.append(f"{where}: unknown thread {t}")
        for w in p.get("watch", []):
            if w not in watch:
                out.append(f"{where}: unknown watch item {w}")
        for k in p.get("stat_keys", []):
            if k not in stats:
                out.append(f"{where}: unknown stat key {k}")
        for h in p.get("ct_history", []):
            if h.get("ref") and h["ref"] not in bills:
                out.append(f"{where}: history ref {h['ref']} not found")
        for c in p.get("current_law", []) + p.get("federal", []):
            if not (c.get("citation") and c.get("plain") and c.get("basis") and url_ok(c.get("url"))):
                out.append(f"{where}: law entry needs citation, plain, basis and https url")
            if c.get("authority_id") and c["authority_id"] not in auth:
                out.append(f"{where}: unknown authority {c['authority_id']}")
        for c in p.get("current_law", []) + p.get("federal", []):
            if c.get("official_url") and not url_ok(c["official_url"]):
                out.append(f"{where}: official_url must be https")
        fc = p.get("filing_check")
        if fc and not (fc.get("text") and ISO.match(fc.get("checked", "")) and url_ok(fc.get("url"))):
            out.append(f"{where}: filing_check needs text, checked date and url")
        if p.get("problem") and len(p["problem"].split()) > 90:
            out.append(f"{where}: problem statement should be 90 words or fewer")
        for s in p.get("reading", []):
            if not (s.get("title") and s.get("why") and url_ok(s.get("url"))):
                out.append(f"{where}: reading entry needs title, why and url")
        for v in p.get("competing_views", []):
            if not url_ok(v.get("source_url")):
                out.append(f"{where}: a competing view needs a source_url")
        # The five required parts of every section.
        summary = p.get("summary") or ""
        if not summary or len(summary.split()) > 120:
            out.append(f"{where}: needs a plain-language summary of 120 words or fewer")
        for part in ("current_law", "ct_history", "reading", "open_questions"):
            if not p.get(part):
                out.append(f"{where}: {part} is empty (every section needs it; say 'none found' as an entry rather than leaving it out)")
        for q in p.get("open_questions", []):
            if q.get("kind") not in OQ_KINDS or not q.get("text"):
                out.append(f"{where}: open question needs text and kind in {sorted(OQ_KINDS)}")
        for e in p.get("current_law", []) + p.get("federal", []) + p.get("ct_history", []):
            if e.get("verification") not in VERIFICATION:
                out.append(f"{where}: claim without a verification status: {str(e.get('citation') or e.get('text'))[:60]}")
        for h in p.get("ct_history", []):
            if h.get("outcome") not in OUTCOMES:
                out.append(f"{where}: history entry needs outcome in {sorted(OUTCOMES)}: {h.get('text', '')[:50]}")
            if h.get("url") and not url_ok(h["url"]):
                out.append(f"{where}: history url must be https")
        for c in p.get("committees_recent", []):
            if c.get("bill_id") and c["bill_id"] not in bills:
                out.append(f"{where}: committee basis bill {c['bill_id']} not found")
        for h in p.get("history", []):
            if not ISO.match(h.get("date", "")) or not h.get("change"):
                out.append(f"{where}: history entries need date and change")
    for p in props:
        for o in p.get("see_also", []):
            if o not in by_id:
                out.append(f"{p['id']}: see_also {o} unknown")
            elif p["id"] not in by_id[o].get("see_also", []):
                out.append(f"{p['id']}: see_also {o} is not two-way")
    check_session_links(load(SESSION), ids, relations, out, SESSION.name, False)
    if FIXTURE.exists():
        check_session_links(load(FIXTURE), ids, relations, out, FIXTURE.name, True)
    try:
        tracked = subprocess.run(["git", "ls-files", "_local-review"], cwd=ROOT, capture_output=True, text=True, check=False).stdout.strip()
        if tracked:
            out.append("a local review folder is tracked by git; remove it from the index (it must stay local)")
        if (DATA / "fixtures").exists() and any((DATA / "fixtures").iterdir()):
            out.append("data/fixtures/ must be empty: test fixtures belong in _dev/fixtures/ (not published)")
    except OSError:
        pass
    return out


def main() -> int:
    found = problems()
    if found:
        print(f"{len(found)} problems")
        for p in found:
            print(" -", p)
        return 1
    d = load(PROPOSALS)
    counts: dict[str, int] = {}
    for p in d["proposals"]:
        counts[p["crosswalk"]["level"]] = counts.get(p["crosswalk"]["level"], 0) + 1
    print(f"Proposals OK: {len(d['proposals'])} proposals, coverage {counts}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
