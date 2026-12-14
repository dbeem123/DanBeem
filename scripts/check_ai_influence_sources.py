#!/usr/bin/env python3
"""Check the AI Money & Influence source watchlist and propose changes for human review.

  python3 scripts/check_ai_influence_sources.py [--only src-id,...] [--out DIR] [--offline]

What it does, per source in data/ai_influence/sources.json, by its `check.method`:
  manual            -> reported as "manual: check by hand" (never fetched)
  link              -> one HEAD/GET to the public URL; reports broken links only
  page_fingerprint  -> one GET of that single public page; compares a SHA-256 of its visible text
                       to the last fingerprint stored in the review state; stores no page content
  lda_api           -> Senate LDA official REST API (lda.gov/api), filings for the configured
                       client/registrant names since the last check

It NEVER edits data/ai_influence/ or the public build. It writes, under --out (default
_review/ai_influence/<UTC date>/, which is git-ignored):
  report.md            human-readable results: changed / no change found / could not check / manual
  proposed_changes.json  candidate edits (source check dates, new filings) for a person to apply
  state.json           fingerprints for next time (copy to _review/ai_influence/state.json to keep)

Permitted access only: no robots-disallowed paths, no login walls, no bulk mirroring, one request
per source per run (LDA: paged API calls within its published rate limits), a descriptive
User-Agent, and a timeout. If a source refuses, the result is "could not check", never a guess.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "data" / "ai_influence" / "sources.json"
REVIEW = ROOT / "_review" / "ai_influence"
UA = "danbeem-ai-influence-checker/0.1 (+https://danbeem.xyz/ai-influence/#/methodology)"
TIMEOUT = 25


class TextOnly(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript"):
            self.skip += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript") and self.skip:
            self.skip -= 1

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def visible_text_hash(html: str) -> str:
    p = TextOnly()
    p.feed(html)
    text = re.sub(r"\s+", " ", " ".join(p.parts)).strip()
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def robots_allows(url: str) -> bool | None:
    parts = urllib.parse.urlsplit(url)
    rp = urllib.robotparser.RobotFileParser()
    rp.set_url(f"{parts.scheme}://{parts.netloc}/robots.txt")
    try:
        req = urllib.request.Request(rp.url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            rp.parse(r.read().decode("utf-8", "replace").splitlines())
    except urllib.error.HTTPError as e:
        if e.code in (404, 410):
            return True
        return None
    except Exception:
        return None
    return rp.can_fetch(UA, url)


def fetch(url: str, method: str = "GET") -> tuple[int, str]:
    req = urllib.request.Request(url, method=method, headers={"User-Agent": UA, "Accept": "text/html,application/json"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        body = r.read(5_000_000).decode("utf-8", "replace") if method == "GET" else ""
        return r.status, body


def check_one(src: dict, state: dict, today: str, offline: bool) -> dict:
    chk = src.get("check") or {"method": "manual"}
    method = chk.get("method", "manual")
    res = {"id": src["id"], "name": src["name"], "method": method, "checked_at": today}
    if method == "manual":
        return {**res, "result": "manual", "detail": chk.get("instructions", "Check by hand; no permitted automated access.")}
    if offline:
        return {**res, "result": "could_not_check", "detail": "offline run"}
    url = chk.get("url") or src["url"]
    allowed = robots_allows(url)
    if allowed is False:
        return {**res, "result": "could_not_check", "detail": "robots.txt disallows this path; switch this source to manual"}
    try:
        if method == "link":
            try:
                status, _ = fetch(url, "HEAD")
            except urllib.error.HTTPError as e:
                if e.code not in (403, 405):
                    raise
                status, _ = fetch(url, "GET")
            return {**res, "result": "no_change", "detail": f"HTTP {status}; link works"}
        if method == "page_fingerprint":
            status, body = fetch(url)
            fp = visible_text_hash(body)
            prev = (state.get(src["id"]) or {}).get("fingerprint")
            state[src["id"]] = {"fingerprint": fp, "at": today}
            if prev is None:
                return {**res, "result": "checked", "detail": "first fingerprint stored; nothing to compare yet"}
            if prev == fp:
                return {**res, "result": "no_change", "detail": "page text unchanged since last check"}
            return {**res, "result": "changed", "detail": "page text changed since last check; open it and review", "url": url}
        if method == "lda_api":
            since = (state.get(src["id"]) or {}).get("at") or chk.get("since", "2025-01-01")
            found = []
            for name in chk.get("names", []):
                q = urllib.parse.urlencode({"client_name": name, "filing_dt_posted_after": since, "page_size": 25})
                status, body = fetch(f"https://lda.gov/api/v1/filings/?{q}")
                for f in json.loads(body).get("results", []):
                    found.append({"client": name, "filing_uuid": f.get("filing_uuid"), "filing_type": f.get("filing_type_display"),
                                  "period": f.get("filing_period_display"), "year": f.get("filing_year"),
                                  "posted": f.get("dt_posted"), "income": f.get("income"), "expenses": f.get("expenses"),
                                  "url": f.get("filing_document_url")})
                time.sleep(1.5)
            state[src["id"]] = {"at": today}
            return {**res, "result": "changed" if found else "no_change", "detail": f"{len(found)} new filing(s) since {since}", "new_filings": found}
        return {**res, "result": "could_not_check", "detail": f"unknown method {method}"}
    except urllib.error.HTTPError as e:
        return {**res, "result": "could_not_check", "detail": f"HTTP {e.code}" + ("; access refused, treat as manual" if e.code in (401, 403, 429) else "")}
    except Exception as e:  # network, TLS, parse
        return {**res, "result": "could_not_check", "detail": f"{type(e).__name__}: {e}"[:200]}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--out", default="")
    ap.add_argument("--offline", action="store_true", help="do not touch the network (for tests)")
    a = ap.parse_args(argv)
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    out = Path(a.out) if a.out else REVIEW / today
    out.mkdir(parents=True, exist_ok=True)
    state_path = REVIEW / "state.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else {}
    sources = json.loads(SOURCES.read_text(encoding="utf-8"))
    only = {x for x in a.only.split(",") if x}
    results = [check_one(s, state, today, a.offline) for s in sources if not only or s["id"] in only]

    proposed = {"generated_at": today, "note": "Proposed edits for human review. Nothing here is published until a person applies it and rebuilds.",
                "source_updates": [], "new_records_to_review": []}
    for r in results:
        if r["result"] == "manual":
            continue
        proposed["source_updates"].append({"id": r["id"], "checked_date": today,
                                           "check_result": {"checked": "checked", "no_change": "no_change", "changed": "changed"}.get(r["result"], "could_not_check"),
                                           "detail": r["detail"]})
        for f in r.get("new_filings", []):
            proposed["new_records_to_review"].append({"from_source": r["id"], **f})
    (out / "proposed_changes.json").write_text(json.dumps(proposed, indent=1) + "\n")
    (out / "state.json").write_text(json.dumps(state, indent=1) + "\n")

    order = ["changed", "could_not_check", "checked", "no_change", "manual"]
    lines = [f"# AI Money & Influence source check, {today}", "",
             "Nothing was published. Review `proposed_changes.json`, apply what holds up to `data/ai_influence/`, add a What Changed entry, then rebuild.", ""]
    counts = {k: sum(r["result"] == k for r in results) for k in order}
    lines.append(" · ".join(f"{k.replace('_', ' ')}: {v}" for k, v in counts.items()))
    lines.append("")
    for k in order:
        rows = [r for r in results if r["result"] == k]
        if rows:
            lines.append(f"## {k.replace('_', ' ').capitalize()}")
            lines += [f"- **{r['name']}** (`{r['id']}`, {r['method']}): {r['detail']}" for r in rows]
            lines.append("")
    (out / "report.md").write_text("\n".join(lines))
    print("\n".join(lines))
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
