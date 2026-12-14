#!/usr/bin/env python3
"""Validate and build the AI Money & Influence dataset.

Source of truth: data/ai_influence/*.json (one file per collection, hand-reviewed).
Build output (the only thing the page and downloads read):
  ai-influence/data/ai_influence.json   one versioned bundle
  ai-influence/data/csv/<collection>.csv  flat CSV per collection
  ai-influence/data/README.md            field guide (generated)

Usage:
  python3 scripts/build_ai_influence.py            validate, then write the build
  python3 scripts/build_ai_influence.py --check    validate and fail if the build is stale (CI)

The validator is fail-closed: an unknown field value, a missing citation, a dangling ID,
a private marker (email, phone, Windows path, draft/lead flag) or an unknown amount written
as zero stops the build.
"""
from __future__ import annotations

import csv
import io
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data" / "ai_influence"
OUT = ROOT / "ai-influence" / "data"

COLLECTIONS = {  # collection -> required ID prefix
    "entities": "ent", "sources": "src", "bills": "bill", "money": "mon", "lobbying": "lob",
    "positions": "pos", "evaluator_disclosures": "evd", "harms": "hrm", "events": "evt",
    "cases": "case", "changes": "chg", "gaps": "gap",
}
CITED = {"money", "lobbying", "positions", "evaluator_disclosures", "harms", "events"}
ID_RE = re.compile(r"^[a-z]+-[a-z0-9]+(?:-[a-z0-9]+)*$")
DATE_RE = re.compile(r"^\d{4}(-\d{2}(-\d{2})?)?$")
PRIVATE_PATTERNS = [
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "email address"),
    (re.compile(r"\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b"), "phone number"),
    (re.compile(r"\b[A-Za-z]:\\"), "Windows path"),
    (re.compile(r"/(home|Users|mnt)/[A-Za-z]"), "local file path"),
    (re.compile(r"\b(CONFIDENTIAL|DO NOT PUBLISH|INTERNAL ONLY|PRIVATE NOTE)\b", re.I), "private marker"),
]
FORBIDDEN_KEYS = {"lead", "leads", "raw", "notes_private", "internal", "draft", "allegation", "tip"}


class Problems(list):
    def add(self, where: str, msg: str) -> None:
        self.append(f"{where}: {msg}")


def load() -> dict:
    data = {}
    meta = json.loads((SRC / "meta.json").read_text(encoding="utf-8"))
    data["meta"], data["vocab"], data["methodology"] = meta["meta"], meta["vocab"], meta["methodology"]
    for coll in COLLECTIONS:
        p = SRC / f"{coll}.json"
        data[coll] = json.loads(p.read_text(encoding="utf-8")) if p.exists() else []
    return data


def walk_strings(obj, path=""):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield from walk_strings(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from walk_strings(v, f"{path}[{i}]")
    elif isinstance(obj, str):
        yield path, obj


def walk_keys(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield k
            yield from walk_keys(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from walk_keys(v)


def ref_fields(rec: dict):
    """Every value that should point at another record."""
    for k in ("payer", "recipient", "recommending_org", "intermediary", "entity", "filer", "client",
              "evaluator", "bill", "case", "superseded_by", "source_id"):
        if isinstance(rec.get(k), str):
            yield k, rec[k]
    for k in ("actors", "funders", "evaluates", "bills", "record_ids", "entities"):
        for v in rec.get(k) or []:
            yield k, v
    for c in rec.get("citations") or []:
        if c.get("source_id"):
            yield "citations.source_id", c["source_id"]
    for p in rec.get("policy_links") or []:
        yield "policy_links.bill", p.get("bill")
    for x in rec.get("no_role_found") or []:
        yield "no_role_found.entity", x.get("entity")


def check_citation(where: str, c: dict, P: Problems) -> None:
    if not str(c.get("url", "")).startswith("https://"):
        P.add(where, "citation url must be https")
    if not c.get("pinpoint"):
        P.add(where, "citation needs a page, section or pinpoint")
    d = c.get("document_date")
    if d is not None and not DATE_RE.match(d):
        P.add(where, f"bad document_date {d!r}")


def validate(D: dict) -> Problems:
    P = Problems()
    V = D["vocab"]
    ids: dict[str, str] = {}
    for coll, prefix in COLLECTIONS.items():
        for i, r in enumerate(D[coll]):
            where = f"{coll}[{i}] {r.get('id', '?')}"
            rid = r.get("id")
            if not rid or not ID_RE.match(rid) or not rid.startswith(prefix + "-"):
                P.add(where, f"id must look like {prefix}-something (lowercase, hyphens)")
            elif rid in ids:
                P.add(where, f"duplicate id (also in {ids[rid]})")
            else:
                ids[rid] = coll
            for k in walk_keys(r):
                if k in FORBIDDEN_KEYS:
                    P.add(where, f"field {k!r} is not allowed in the public dataset")
            for path, s in walk_strings(r):
                for rx, label in PRIVATE_PATTERNS:
                    if rx.search(s) and not path.endswith(".url") and "url" not in path.split(".")[-1]:
                        P.add(where + path, f"looks like a {label}")
    all_ids = set(ids)

    def enum(where, field, value, vocab):
        if value not in V[vocab]:
            P.add(where, f"{field}={value!r} not in vocab.{vocab}")

    for coll in COLLECTIONS:
        for i, r in enumerate(D[coll]):
            where = f"{coll}[{i}] {r.get('id', '?')}"
            for field, ref in ref_fields(r):
                if ref not in all_ids:
                    P.add(where, f"{field} points at unknown id {ref!r}")
            for d in ("date", "verified_date", "period_start", "period_end", "checked_date", "source_date"):
                if r.get(d) is not None and not DATE_RE.match(str(r[d])):
                    P.add(where, f"{d} must be YYYY, YYYY-MM or YYYY-MM-DD")
            if coll in CITED:
                if not r.get("citations"):
                    P.add(where, "needs at least one citation")
                for j, c in enumerate(r.get("citations") or []):
                    check_citation(f"{where} citation[{j}]", c, P)
                for k in ("verified_date", "supports", "does_not_support", "jurisdiction"):
                    if not r.get(k):
                        P.add(where, f"missing {k}")
                enum(where, "verification", r.get("verification"), "verification")

    for i, r in enumerate(D["entities"]):
        enum(f"entities[{i}]", "type", r.get("type"), "entity_type")
    for i, r in enumerate(D["sources"]):
        w = f"sources[{i}] {r.get('id')}"
        for k in ("name", "url", "publisher", "covers", "cannot_establish", "checked_date"):
            if not r.get(k):
                P.add(w, f"missing {k}")
        enum(w, "kind", r.get("kind"), "source_kind")
        enum(w, "update_method", r.get("update_method"), "update_method")
        enum(w, "check_result", r.get("check_result"), "check_result")
        chk = r.get("check") or {}
        enum(w, "check.method", chk.get("method"), "check_method")
        if chk.get("method") not in ("manual", None) and not chk.get("basis"):
            P.add(w, "an automated check needs a 'basis' saying why that access is permitted")
    for i, r in enumerate(D["money"]):
        w = f"money[{i}] {r.get('id')}"
        enum(w, "flow_type", r.get("flow_type"), "flow_type")
        enum(w, "status", r.get("status"), "money_status")
        if r.get("amount") is None and not r.get("amount_note"):
            P.add(w, "unknown amount needs amount_note (unknown is never zero)")
        if r.get("amount") == 0 and not r.get("amount_is_true_zero"):
            P.add(w, "amount 0 is only allowed with amount_is_true_zero: true")
        if r.get("amount") is not None and not r.get("currency"):
            P.add(w, "amount needs currency")
        if r.get("status") == "paid" and r.get("flow_type") == "grant" and not r.get("payment_evidence"):
            P.add(w, "status 'paid' needs payment_evidence (a recommendation or award is not a payment)")
        for k in ("payer", "recipient"):
            if not r.get(k):
                P.add(w, f"missing {k}")
    for i, r in enumerate(D["lobbying"]):
        w = f"lobbying[{i}] {r.get('id')}"
        enum(w, "type", r.get("type"), "lobbying_type")
        if r.get("amount") is not None and len(r.get("bills") or []) and not r.get("allocation_evidence"):
            if not r.get("amount_scope"):
                P.add(w, "an amount on a filing that lists bills must say amount_scope (e.g. whole filing period, all issues); never allocate to one bill without allocation_evidence")
    for i, r in enumerate(D["positions"]):
        enum(f"positions[{i}]", "position", r.get("position"), "position")
    for i, r in enumerate(D["harms"]):
        w = f"harms[{i}] {r.get('id')}"
        enum(w, "harm_type", r.get("harm_type"), "harm_type")
        if r.get("record_kind") not in ("report", "finding", "policy_text"):
            P.add(w, "record_kind must be 'report', 'finding' or 'policy_text'")
    for i, r in enumerate(D["events"]):
        w = f"events[{i}] {r.get('id')}"
        enum(w, "type", r.get("type"), "event_type")
        enum(w, "attribution", r.get("attribution", "na"), "attribution")
    for i, b in enumerate(D["bills"]):
        w = f"bills[{i}] {b.get('id')}"
        for j, v in enumerate(b.get("versions") or []):
            enum(f"{w} versions[{j}]", "verification", v.get("verification"), "verification")
            if not str(v.get("url", "")).startswith("https://"):
                P.add(f"{w} versions[{j}]", "version url must be https")
        sc = b.get("scope") or {}
        for k in ("applies_to", "does_not_apply_to", "local_model_note", "citations", "verified_date"):
            if not sc.get(k):
                P.add(w, f"scope missing {k}")
        for j, c in enumerate(sc.get("citations") or []):
            check_citation(f"{w} scope citation[{j}]", c, P)
    for i, c in enumerate(D["cases"]):
        for j, x in enumerate(c.get("competing_explanations") or []):
            for e in x.get("explanations") or []:
                if not e.get("citations"):
                    P.add(f"cases[{i}] explanation[{j}]", "each explanation needs a citation")
            if x.get("attribution"):
                enum(f"cases[{i}] explanation[{j}]", "attribution", x["attribution"], "attribution")
    for i, c in enumerate(D["changes"]):
        enum(f"changes[{i}]", "type", c.get("type"), "change_type")
    return P


FLAT = {
    "entities": ["id", "name", "type", "aliases", "website", "note"],
    "sources": ["id", "name", "url", "publisher", "kind", "update_method", "feed_url", "covers", "cannot_establish", "terms_note", "source_date", "checked_date", "check_result"],
    "money": ["id", "flow_type", "status", "payer", "recommending_org", "intermediary", "recipient", "purpose", "amount", "currency", "amount_note", "date", "jurisdiction", "verification", "verified_date", "supports", "does_not_support", "superseded_by", "citation_urls", "citation_pinpoints"],
    "lobbying": ["id", "type", "title", "filer", "client", "bills", "period_start", "period_end", "amount", "currency", "amount_scope", "amount_note", "jurisdiction", "summary", "verification", "verified_date", "supports", "does_not_support", "citation_urls", "citation_pinpoints"],
    "positions": ["id", "entity", "bill", "position", "stage", "date", "summary", "jurisdiction", "verification", "verified_date", "supports", "does_not_support", "citation_urls", "citation_pinpoints"],
    "evaluator_disclosures": ["id", "evaluator", "funders", "in_kind", "conflict_policy", "evaluates", "date", "summary", "jurisdiction", "verification", "verified_date", "supports", "does_not_support", "citation_urls", "citation_pinpoints"],
    "harms": ["id", "title", "harm_type", "record_kind", "date", "summary", "jurisdiction", "verification", "verified_date", "supports", "does_not_support", "citation_urls", "citation_pinpoints"],
    "events": ["id", "case", "date", "type", "title", "actors", "summary", "requested", "enacted", "attribution", "jurisdiction", "verification", "verified_date", "supports", "does_not_support", "citation_urls", "citation_pinpoints"],
    "changes": ["id", "date", "type", "note", "record_ids"],
    "gaps": ["id", "topic", "gap", "next_step"],
}


def flat_value(r: dict, k: str) -> str:
    if k == "citation_urls":
        return " | ".join(c["url"] for c in r.get("citations") or [])
    if k == "citation_pinpoints":
        return " | ".join(c.get("pinpoint", "") for c in r.get("citations") or [])
    v = r.get(k)
    if v is None:
        return ""
    if isinstance(v, list):
        return " | ".join(str(x) for x in v)
    return str(v)


def render_csv(coll: str, rows: list) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(FLAT[coll])
    for r in rows:
        w.writerow([flat_value(r, k) for k in FLAT[coll]])
    return buf.getvalue()


def render_readme(D: dict) -> str:
    m = D["meta"]
    lines = [
        "# AI Money & Influence: data and downloads", "",
        f"Dataset version **{m['version']}**, records last verified {m['last_verified']}. Generated by `scripts/build_ai_influence.py`; do not edit by hand.", "",
        "- [`ai_influence.json`](ai_influence.json) is the whole dataset, the same file the page reads.",
        "- CSV files below flatten one collection each. Lists are joined with ` | `. An empty amount means **not disclosed or unknown**, never zero.", "",
        "## Rules every record follows", "",
    ] + [f"- {x}" for x in m["reading_rules"]] + ["", "## Files and fields", ""]
    for coll, cols in FLAT.items():
        lines.append(f"### [`csv/{coll}.csv`](csv/{coll}.csv) ({len(D[coll])} rows)")
        lines.append("")
        lines.append("Columns: " + ", ".join(f"`{c}`" for c in cols))
        lines.append("")
    lines += ["## Vocabularies", ""]
    for name, vals in D["vocab"].items():
        lines.append(f"**{name}**: " + "; ".join(f"`{k}` = {v}" for k, v in vals.items()))
        lines.append("")
    lines += ["## Licence and reuse", "", m["licence_note"], ""]
    return "\n".join(lines)


def build(D: dict) -> dict[Path, str]:
    bundle = {k: D[k] for k in ("meta", "vocab", "methodology", *COLLECTIONS)}
    files = {OUT / "ai_influence.json": json.dumps(bundle, ensure_ascii=False, indent=1) + "\n",
             OUT / "README.md": render_readme(D)}
    for coll in FLAT:
        files[OUT / "csv" / f"{coll}.csv"] = render_csv(coll, D[coll])
    return files


def main(argv: list[str]) -> int:
    D = load()
    P = validate(D)
    if P:
        print(f"AI influence dataset: {len(P)} problem(s)", file=sys.stderr)
        for p in P:
            print("  - " + p, file=sys.stderr)
        return 1
    files = build(D)
    if "--check" in argv:
        stale = [str(p.relative_to(ROOT)) for p, s in files.items() if not p.exists() or p.read_text(encoding="utf-8") != s]
        extra = [str(p.relative_to(ROOT)) for p in OUT.rglob("*") if p.is_file() and p not in files]
        if stale or extra:
            print("Build is stale; run python3 scripts/build_ai_influence.py", stale, extra, file=sys.stderr)
            return 1
        print(f"AI influence dataset OK ({sum(len(D[c]) for c in COLLECTIONS)} records), build up to date")
        return 0
    for p, s in files.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(s, encoding="utf-8", newline="\n")
    print(f"Built {len(files)} files from {sum(len(D[c]) for c in COLLECTIONS)} records")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
