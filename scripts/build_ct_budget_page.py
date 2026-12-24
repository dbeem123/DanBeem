"""Generate /legislation/budget/ from data/ct_ltc_budget_context.json.

The page is fully static, like /legislation/law/: every number is in the HTML with its source, so it works
without JavaScript and prints. Masthead, navigation and footer are copied from /legislation/2027/.

Run: python scripts/build_ct_budget_page.py           (validates, then rewrites legislation/budget/index.html)
     python scripts/build_ct_budget_page.py --check   (validates and fails if the page is out of date)
"""
from __future__ import annotations

import html
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
CONTEXT = DATA / "ct_ltc_budget_context.json"
TEMPLATE = ROOT / "legislation/2027/index.html"
OUT = ROOT / "legislation/budget/index.html"
OFFICIAL_HOSTS = (".ct.gov", "cga.ct.gov", "govinfo.gov")
STATUS = {"enacted": "Enacted", "not_enacted": "Not enacted"}


def esc(value) -> str:
    return html.escape(str(value), quote=True)


def cited(doc: dict) -> set:
    used = set()

    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k == "sources" and isinstance(v, list):
                    used.update(v)
                elif k in ("source", "target_source"):
                    used.add(v)
                else:
                    walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk({k: v for k, v in doc.items() if k != "sources"})
    return used


def problems(doc: dict, proposals: dict) -> list[str]:
    out = []
    sources, ids = doc.get("sources", {}), {p["id"] for p in proposals["proposals"]}
    used = cited(doc)
    out += [f"unknown source {i}" for i in sorted(used - set(sources))]
    out += [f"source {i} is never cited" for i in sorted(set(sources) - used)]
    for i, s in sources.items():
        u = urlparse(s.get("url", ""))
        if u.scheme != "https" or not (u.hostname or "").endswith(OFFICIAL_HOSTS):
            out.append(f"source {i}: needs an official https link")
        if not s.get("label") or not s.get("publisher"):
            out.append(f"source {i}: needs a label and publisher")
    if set(doc.get("costs", {})) != ids:
        out.append(f"costs must cover every 2027 proposal exactly: {sorted(set(doc.get('costs', {})) ^ ids)}")
    for pid, rows in doc.get("costs", {}).items():
        for r in rows:
            if r.get("status") not in STATUS or not all(r.get(k) for k in ("bill", "estimate", "by", "source")):
                out.append(f"{pid}: a cost entry needs a bill, status, estimate, who made it and a source")
    for name in ("key_facts", "decided", "federal", "capacity"):
        out += [f"{name}: entry without a source" for x in doc.get(name, []) if not x.get("sources")]
    for y in doc["spending"]["years"]:
        if not 0 < y["community_pct"] < 100:
            out.append(f"spending {y['fy']}: bad percentage")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", doc.get("last_updated", "")):
        out.append("last_updated must be YYYY-MM-DD")
    return out


def render(doc: dict, proposals: dict) -> str:
    src = doc["sources"]

    def cite(ids) -> str:
        ids = [ids] if isinstance(ids, str) else ids
        links = []
        for i in ids:
            pin = f", {src[i]['pinpoint']}" if src[i].get("pinpoint") else ""
            links.append(f'<a href="{esc(src[i]["url"])}">{esc(src[i]["label"])}</a>{esc(pin)}')
        return f'<span class="src">Source: {"; ".join(links)}</span>'

    def table(caption, columns, rows) -> str:
        head = "".join(f'<th scope="col">{esc(c)}</th>' for c in columns)
        body = "".join("<tr>" + f'<th scope="row">{r[0]}</th>'
                       + "".join(f'<td data-label="{esc(c)}">{v}</td>' for c, v in zip(columns[1:], r[1:])) + "</tr>" for r in rows)
        return (f'<div class="table-scroll"><table class="budget-table"><caption>{esc(caption)}</caption>'
                f"<thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>")

    def panel(anchor, eyebrow, title, body) -> str:
        return (f'<section class="wrap content-section" aria-labelledby="{anchor}"><div class="panel">'
                f'<div class="eyebrow">{esc(eyebrow)}</div><h2 id="{anchor}">{esc(title)}</h2>{body}</div></section>')

    facts = "".join(f'<div class="card fact"><strong>{esc(f["value"])}</strong><p>{esc(f["text"])}</p>{cite(f["sources"])}</div>' for f in doc["key_facts"])

    sp = doc["spending"]
    top = max(y["total"] for y in sp["years"])
    bars, rows = [], []
    for y in sp["years"]:
        com = y.get("community_amount", y["total"] * y["community_pct"] / 100)  # reported dollars when the source gives them
        inst = y.get("institution_amount", y["total"] - com)
        total = f"${y['total'] / 1000:.2f} billion"
        tip = lambda name, v, p: f"FY {y['fy']} {name}: about ${v / 1000:.2f} billion ({p}%)"  # noqa: E731
        bars.append(f'<div class="bar-row"><span class="bar-label">{y["fy"]}</span><span class="bar-track">'
                    f'<span class="seg community" tabindex="0" role="img" style="width:{com / top * 86:.2f}%" data-tip="{esc(tip("community", com, y["community_pct"]))}" aria-label="{esc(tip("community", com, y["community_pct"]))}"></span>'
                    f'<span class="seg institution" tabindex="0" role="img" style="width:{inst / top * 86:.2f}%" data-tip="{esc(tip("institutions", inst, 100 - y["community_pct"]))}" aria-label="{esc(tip("institutions", inst, 100 - y["community_pct"]))}"></span>'
                    f'<span class="bar-total">${y["total"] / 1000:.2f}B</span></span></div>')
        rows.append([f"FY {y['fy']}", total, f"{y['medicaid_pct']}%", f"{y['community_pct']}% / {100 - y['community_pct']}%",
                     f"{y['clients_community_pct']}% / {100 - y['clients_community_pct']}%"])
    chart = ('<figure class="budget-chart"><figcaption><strong>Medicaid long-term care spending by state fiscal year</strong></figcaption>'
             '<div class="legend"><span><i class="key community"></i>Community care</span><span><i class="key institution"></i>Institutions</span></div>'
             + "".join(bars) + "</figure>")
    money = (chart + table("The same figures as a table", ["Year", "Total", "Share of all Medicaid", "Dollars: community / institutions", "People: community / institutions"], rows)
             + f'<p class="microcopy">{esc(sp["note"])} {cite(sp["source"])}</p><p>{esc(sp["target"])} {cite(sp["target_source"])}</p>'
             + '<h3>By program</h3>' + table("Spending by program, FY 2024", ["Program", "Amount", "Note"], [[esc(a), esc(b), esc(c)] for a, b, c in doc["programs"]["rows"]])
             + f'<p class="microcopy">{esc(doc["programs"]["note"])} {cite(doc["programs"]["source"])}</p>'
             + '<h3>State budget lines</h3>' + table("State budget accounts", ["Account", *doc["accounts"]["columns"]], [[esc(c) for c in r] for r in doc["accounts"]["rows"]])
             + f'<p class="microcopy">{esc(doc["accounts"]["note"])} {cite(doc["accounts"]["source"])}</p>')

    decided = table("Already in law or in the budget", ["Item", "When", "Amount", "Conditions and source"],
                    [[esc(d["item"]), esc(d["when"]), esc(d["amount"] or "None stated"), f'{esc(d["condition"])} {cite(d["sources"])}'] for d in doc["decided"]])
    o = doc["outlook"]
    outlook = (table("Projected General Fund balance", ["Office", *o["columns"]], [[f'{esc(r["who"])} {cite(r["sources"])}', *[esc(c) for c in r["cells"]]] for r in o["rows"]])
               + f'<p class="microcopy">{esc(o["note"])}</p><ul class="fact-list">'
               + "".join(f'<li>{esc(p["text"])} {cite(p["sources"])}</li>' for p in o["points"]) + "</ul>")
    federal = table("Federal changes", ["Change", "When", "What it does"], [[esc(f["item"]), esc(f["when"]), f'{esc(f["effect"])} {cite(f["sources"])}'] for f in doc["federal"]])

    cost_blocks = []
    for p in proposals["proposals"]:
        items = doc["costs"][p["id"]]
        body = ("<ul class=\"fact-list\">" + "".join(
            f'<li><span class="status-pill cost-{r["status"]}">{STATUS[r["status"]]}</span> <strong>{esc(r["bill"])}:</strong> {esc(r["estimate"])} ({esc(r["by"])}).'
            f'{" " + esc(r["note"]) if r["note"] else ""} {cite(r["source"])}</li>' for r in items) + "</ul>") if items else '<p class="none-found">No official estimate found.</p>'
        cost_blocks.append(f'<div class="cost-topic" id="cost-{p["id"]}"><h3>{esc(p["number"])} <a href="/legislation/2027/#{p["id"]}">{esc(p["title"])}</a></h3>{body}</div>')
    none = sum(1 for v in doc["costs"].values() if not v)
    costs = (f'<p>What official offices said earlier bills would cost, by 2027 research topic. {none} of {len(doc["costs"])} topics have no official estimate. '
             'Bills, versions and years differ, so do not add or compare the figures.</p>' + "".join(cost_blocks))
    capacity = '<ul class="fact-list">' + "".join(f'<li>{esc(c["text"])} {cite(c["sources"])}</li>' for c in doc["capacity"]) + "</ul>"
    about = "<ul>" + "".join(f"<li>{esc(x)}</li>" for x in doc["limitations"]) + "</ul>"
    m, d = int(doc["last_updated"][5:7]), int(doc["last_updated"][8:])
    checked = f"{['January','February','March','April','May','June','July','August','September','October','November','December'][m - 1]} {d}, {doc['last_updated'][:4]}"
    main = f"""
  <main id="main-content">
    <section class="hero wrap" aria-labelledby="budget-title">
      <div class="panel">
        <div class="breadcrumb"><a href="/legislation/">Legislative Tracker</a> / Budget and Medicaid</div>
        <div class="pill">Background for 2027</div>
        <h1 id="budget-title">{esc(doc["title"])}</h1>
        <p>Some long-term care proposals would add to state costs. This page shows what the state spends now, what is already decided for 2027, and what official offices said earlier bills would cost. Checked {checked}.</p>
        <nav class="dossier-guide" aria-label="On this page"><a href="#money">Where the money goes</a><a href="#decided">Already decided</a><a href="#outlook">State budget outlook</a><a href="#federal">Federal changes</a><a href="#costs">Cost estimates by topic</a><a href="#capacity">Beds and waiting lists</a><a href="#about-budget">About these numbers</a></nav>
        <div class="notice warning">Independent research, not affiliated with the Connecticut Long Term Care Ombudsman Program or any State agency. It does not recommend spending levels or legislation.</div>
        <div class="fact-grid">{facts}</div>
      </div>
    </section>
    {panel("money", "Spending", "Where the money goes", money)}
    {panel("decided", "Settled", "Already decided for 2027", decided)}
    {panel("outlook", "State budget", "The state budget outlook", outlook)}
    {panel("federal", "Washington", "Federal changes on the way", federal)}
    {panel("costs", "Price tags", "Official cost estimates by topic", costs)}
    {panel("capacity", "Capacity", "Beds and waiting lists", capacity)}
    {panel("about-budget", "Method", "About these numbers", about + '<p class="subtle">Data: <a href="/data/ct_ltc_budget_context.json">ct_ltc_budget_context.json</a>.</p>')}
  </main>
"""
    style = """
  <style>
    .fact-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:12px; margin-top:14px; }
    .fact { padding:16px; }
    .fact strong { display:block; font-size:24px; line-height:1.2; font-weight:850; color:var(--ltcop-navy); }
    .fact p { margin:6px 0; font-size:14px; line-height:1.45; }
    .dossier-guide { display:flex; flex-wrap:wrap; gap:6px 14px; }
    .eyebrow + h2 { margin-top:2px; }
    #main-content h3 { margin:22px 0 6px; }
    .src { font-size:12px; color:var(--ltcop-muted); overflow-wrap:anywhere; }
    .src a { color:var(--ltcop-muted); }
    .budget-table { width:100%; border-collapse:collapse; }
    .budget-table caption { text-align:left; padding:12px 14px; font-weight:800; }
    .budget-table th, .budget-table td { padding:10px 14px; text-align:left; vertical-align:top; border-top:1px solid var(--ltcop-border); }
    .budget-table thead th { font-size:12px; }
    .budget-table tbody th { font-weight:800; min-width:150px; }
    .budget-table td { font-variant-numeric:tabular-nums; }
    .budget-table .src { display:block; font-weight:400; margin-top:4px; }
    .budget-chart { margin:14px 0 8px; max-width:760px; }
    .legend { display:flex; gap:18px; margin:8px 0; font-size:13px; }
    .key { display:inline-block; width:12px; height:12px; border-radius:3px; margin-right:6px; vertical-align:-1px; }
    .community { background:#2a78d6; } .institution { background:#eb6834; }
    .bar-row { display:grid; grid-template-columns:44px 1fr; align-items:center; margin:8px 0; }
    .bar-label { font-size:13px; font-weight:700; }
    .bar-track { display:flex; align-items:center; gap:2px; }
    .seg { position:relative; display:block; height:22px; }
    .seg.institution { border-radius:0 4px 4px 0; }
    .seg:focus-visible { outline:3px solid var(--ltcop-navy); outline-offset:2px; }
    .seg:hover::after, .seg:focus::after { content:attr(data-tip); position:absolute; left:0; bottom:calc(100% + 6px); z-index:5; width:max-content; max-width:210px; padding:6px 9px; border-radius:6px; background:var(--ltcop-navy-deep); color:#fff; font-size:12px; line-height:1.35; }
    .seg.institution:hover::after, .seg.institution:focus::after { left:auto; right:0; }
    .bar-total { margin-left:8px; font-size:13px; font-weight:800; font-variant-numeric:tabular-nums; }
    .fact-list { padding-left:20px; } .fact-list li { margin:8px 0; }
    .cost-topic { padding:4px 0 10px; border-top:1px solid var(--ltcop-border); scroll-margin-top:12px; }
    #main-content .cost-topic h3 { margin:12px 0 4px; font-size:16px; }
    .cost-topic:target { background:var(--ltcop-info); }
    .none-found { margin:4px 0; color:var(--ltcop-muted); }
    .status-pill { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; font-weight:800; border:1px solid; }
    body.ltcop-dashboard .status-pill.cost-enacted { color:#0b4f2e; background:#e6f4ec; border-color:#9fd1b4; }
    body.ltcop-dashboard .status-pill.cost-not_enacted { color:#5a4600; background:#fff8db; border-color:#e5cf7a; }
    @media (max-width:760px) {
      .budget-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
      .budget-table tr { display:block; padding:8px 0; border-top:1px solid var(--ltcop-border); }
      .budget-table tbody th, .budget-table td { display:block; border:0; padding:3px 12px; }
      .budget-table td:empty { display:none; }
      .budget-table td::before { content:attr(data-label) ": "; font-weight:700; color:var(--ltcop-muted); }
    }
    @media print { .ltcop-masthead, footer, .dossier-guide { display:none !important; } .cost-topic, tr { break-inside:avoid; } .seg { print-color-adjust:exact; -webkit-print-color-adjust:exact; } }
  </style>
"""
    tpl = TEMPLATE.read_text(encoding="utf-8")
    head = tpl[:tpl.index("</head>")]
    head = re.sub(r"<title>.*?</title>", f"<title>{esc(doc['title'])} | CT Long-Term Care Advocacy</title>", head, flags=re.S)
    head = re.sub(r'<meta name="description" content="[^"]*"', '<meta name="description" content="What Connecticut spends on long-term care, what is already decided for 2027, and official cost estimates for each 2027 research topic, with sources."', head)
    for script in ("ct-session-tracker", "ct-proposals-2027"):
        head = re.sub(rf'\s*<script defer src="/Assets/{script}\.js"></script>', "", head)
    head = re.sub(r"\s*<style>.*?</style>", "", head, count=1, flags=re.S) + style
    pre_main = tpl[tpl.index("<body"):tpl.index("<main")]
    post_main = tpl[tpl.index("</main>") + len("</main>"):]
    post_main = post_main.replace("2027 Long-Term Care Bill Tracker. Research support; not an official position.", "Budget and Medicaid background. Research support; not an official position.")
    post_main = post_main.replace('<div id="toast" class="toast" role="status" aria-live="polite"></div>', "")
    return head + "</head>\n" + pre_main.rstrip() + main + post_main


def main(argv: list[str]) -> int:
    doc = json.loads(CONTEXT.read_text(encoding="utf-8"))
    proposals = json.loads((DATA / "ct_ltcop_proposals_2027.json").read_text(encoding="utf-8"))
    found = problems(doc, proposals)
    if found:
        print("\n".join(f" - {x}" for x in found))
        return 1
    page = render(doc, proposals)
    if "--check" in argv:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != page:
            print("Out of date. Run python scripts/build_ct_budget_page.py")
            return 1
        print(f"Budget page OK: {len(doc['sources'])} sources, {len(doc['costs'])} topics.")
        return 0
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(page, encoding="utf-8")
    print(f"Wrote {OUT.relative_to(ROOT)}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
