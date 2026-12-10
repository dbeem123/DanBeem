"""Browser check for the 2027 proposals workspace, the testimony builder and regressions,
at phone (390) and desktop (1280) widths.

Public mode is served as http://127.0.0.2 (not a local host name the pages recognize), so the pages never
request /_local-review/ or /_dev/. Local mode uses http://127.0.0.1: test fixtures (?fixture=1) and, if a
_local-review/review.js file exists on this computer, its extension block are checked there.
--links-report writes every link found in the 16 sections, with internal links checked.

Usage: python scripts/check_ct_proposals_browser.py [--channel msedge] [--shots DIR]
"""
from __future__ import annotations

import argparse
import json
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
LOCAL_REVIEW = ROOT / "_local-review" / "review.js"


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check_links(page, base: str, report: Path | None) -> None:
    """Every link in the 16 sections: internal links must load (and anchors exist); external links are listed."""
    page.goto(f"{base}/legislation/2027/")
    page.wait_for_selector("#p-briefs details")
    hrefs = sorted(set(page.eval_on_selector_all("#p-briefs a[href]", "els => els.map(e => e.getAttribute('href'))")))
    internal, external, broken = [], [], []
    cache: dict[str, str] = {}
    for h in hrefs:
        if h.startswith("#"):
            ok = page.evaluate("(id) => !!document.getElementById(id)", h[1:])
            internal.append({"href": h, "ok": ok}); broken += [] if ok else [h]
        elif h.startswith("/"):
            path, _, frag = h.partition("#")
            if path not in cache:
                r = page.request.get(f"{base}{path}")
                cache[path] = r.text() if r.ok else ""
            ok = bool(cache[path]) and (not frag or f'id="{frag}"' in cache[path] or path.startswith("/legislation/2027/") or path == "/legislation/")
            internal.append({"href": h, "ok": ok}); broken += [] if ok else [h]
        else:
            external.append(h)
    if report:
        report.write_text(json.dumps({"internal": internal, "external": external, "broken_internal": broken}, indent=1), encoding="utf-8")
    assert not broken, broken


def run(channel: str | None, shots: Path | None, links_report: Path | None = None) -> None:
    handler = partial(Quiet, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.2", 0), handler) as server, ThreadingHTTPServer(("127.0.0.1", 0), handler) as local:
        for srv in (server, local):
            Thread(target=srv.serve_forever, daemon=True).start()
        public, review = f"http://127.0.0.2:{server.server_port}", f"http://127.0.0.1:{local.server_port}"
        with sync_playwright() as drv:
            browser = drv.chromium.launch(**({"channel": channel} if channel else {}))
            for width in (390, 1280):
                ctx = browser.new_context(viewport={"width": width, "height": 900}, accept_downloads=True)
                page = ctx.new_page()
                errors: list[str] = []
                private_requests: list[str] = []
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.on("request", lambda r: private_requests.append(r.url) if ("/_local-review/" in r.url or "/_dev/" in r.url) else None)
                shot = (lambda name: page.screenshot(path=str(shots / f"{name}-{width}.png"), full_page=False)) if shots else (lambda name: None)

                # 1. Public mode: quick reference, filters, empty state, deep link, keyboard.
                page.goto(f"{public}/legislation/2027/")
                expect(page.locator("#p-table tbody tr")).to_have_count(16)
                expect(page.locator(".local-review-block")).to_have_count(0)
                expect(page.locator(".fixture-banner")).to_have_count(0)
                expect(page.locator("#bill-lists")).to_contain_text("No 2027 bills have been verified for this tracker yet.")
                expect(page.locator("#p-table")).to_contain_text("No bill identified")
                page.locator("#proposals-title").scroll_into_view_if_needed()
                shot("2027-quick-reference")
                page.select_option("#p-coverage", "law_only")
                expect(page.locator("#p-table tbody tr")).to_have_count(3)
                page.select_option("#p-coverage", "all")
                page.select_option("#p-setting", "RCH")
                rch = page.locator("#p-table tbody tr").count()
                assert 0 < rch < 16, rch
                page.select_option("#p-setting", "all")
                page.select_option("#p-status", "bill_filed")
                expect(page.locator("#p-table")).to_contain_text("No proposals match these filters")
                expect(page.locator("#p-result")).to_have_text("0 of 16 proposals shown.")
                shot("2027-empty-state")
                page.select_option("#p-status", "all")
                page.fill("#p-search", "sills")
                expect(page.locator("#p-table tbody tr")).to_have_count(1)
                expect(page.locator("#p-table tbody tr th")).to_have_text("6.2")
                page.fill("#p-search", "")
                # deep link, including one hidden by a filter
                page.select_option("#p-area", "1")
                page.goto(f"{public}/legislation/2027/#p27-7-3")
                expect(page.locator("#p27-7-3")).to_have_attribute("open", "")
                expect(page.locator("#p27-7-3")).to_contain_text("17a-878(b)")
                expect(page.locator("#p27-7-3")).to_contain_text("Open research questions")
                page.wait_for_timeout(700)
                shot("2027-deep-link-brief")
                # keyboard: summary toggles with Enter
                summary = page.locator("#p27-6-2 > summary")
                summary.focus()
                page.keyboard.press("Enter")
                expect(page.locator("#p27-6-2")).to_have_attribute("open", "")
                page.keyboard.press("Enter")
                expect(page.locator("#p27-6-2")).not_to_have_attribute("open", "")
                page.focus("#p-search")
                page.keyboard.press("Tab")
                assert page.evaluate("document.activeElement.id") == "p-setting"
                # source links present and well formed
                hrefs = page.eval_on_selector_all("#p27-6-3 a", "els => els.map(e => e.getAttribute('href'))")
                assert hrefs and all(h.startswith(("https://", "/", "#")) for h in hrefs), hrefs
                assert not private_requests, private_requests

                # 1b. Every one of the 16 sections opens from its permanent link with all five parts.
                props_by = {p["id"]: p for p in json.loads((ROOT / "data" / "ct_ltcop_proposals_2027.json").read_text(encoding="utf-8"))["proposals"]}
                tmy_by = json.loads((ROOT / "data" / "testimony_by_proposal.json").read_text(encoding="utf-8"))["by_proposal"]
                fa_by = json.loads((ROOT / "data" / "fiscal_legislative_analysis_by_proposal.json").read_text(encoding="utf-8"))["by_proposal"]
                re_by = json.loads((ROOT / "data" / "research_evidence_by_proposal.json").read_text(encoding="utf-8"))["by_proposal"]
                ids = list(props_by)
                assert len(ids) == 16, ids
                for pid in ids:
                    page.goto(f"{public}/legislation/2027/#{pid}")
                    sec = page.locator(f"#{pid}")
                    expect(sec).to_have_attribute("open", "")
                    for part in ("summary", "current-law", "history", "reading", "open-questions", "past-testimony"):
                        blk = sec.locator(f'[data-part="{part}"]')
                        expect(blk).to_have_count(1)
                        expect(blk.locator("li, p.issue-summary, p.microcopy").first).to_be_visible()
                    n_tmy = sum(1 for e in tmy_by.get(pid, []) if e["verification"] == "verified")
                    past_blk = sec.locator('[data-part="past-testimony"]')
                    if n_tmy:
                        expect(past_blk.locator("li")).to_have_count(n_tmy)
                        expect(past_blk).to_contain_text("What the testimony says (summary)")
                        assert all(h.startswith("https://www.cga.ct.gov/") for h in past_blk.locator("a").evaluate_all("els => els.map(e => e.href)"))
                    else:
                        expect(past_blk).to_contain_text("No verified testimony link yet")
                    fa = sum(1 for e in fa_by.get(pid, []) if e["verification"] == "verified")
                    fa_blk = sec.locator('[data-part="fiscal-analysis"]')
                    if fa:
                        expect(fa_blk.locator("ul.analysis-list > li")).to_have_count(fa)
                        assert all(h.startswith("https://www.cga.ct.gov/") for h in fa_blk.locator("a").evaluate_all("els => els.map(e => e.href)"))
                    else:
                        expect(fa_blk).to_contain_text("No verified fiscal or legislative analysis yet.")
                    rn = sum(1 for e in re_by.get(pid, []) if e["verification"] == "verified")
                    re_blk = sec.locator('[data-part="research-evidence"]')
                    if rn:
                        expect(re_blk.locator("ul.research-list > li")).to_have_count(rn)
                        expect(re_blk.locator("ul.research-caveats")).to_have_count(rn)
                        assert all(h.startswith("https://") for h in re_blk.locator("a").evaluate_all("els => els.map(e => e.href)"))
                    else:
                        expect(re_blk).to_contain_text("No verified data or research yet.")
                    pdata = props_by[pid]
                    if pdata.get("problem"):
                        expect(sec.locator(".issue-problem")).to_contain_text("The problem:")
                    if any(h.get("outcome") == "not_enacted" for h in pdata["ct_history"]):
                        expect(sec.locator(".outcome-not_enacted").first).to_be_visible()
                    if any(h.get("outcome") == "enacted" for h in pdata["ct_history"]):
                        expect(sec.locator(".outcome-enacted").first).to_be_visible()
                    expect(sec.locator(".filing-check")).to_contain_text("No 2027 bill verified")
                    n_off = sum(1 for c in pdata["current_law"] + pdata["federal"] if c.get("official_url") and c["official_url"] != c["url"])
                    expect(sec.locator('a:text-is("Official text")')).to_have_count(n_off)
                    expect(sec.locator('[data-part="open-questions"] h4')).to_have_text(re.compile("Open research questions", re.I))
                expect(page.locator("#p27-5-2 .verify-verified_unofficial").first).to_be_visible()
                if width == 1280:
                    page.goto(f"{public}/legislation/2027/#p27-1-1")
                    page.wait_for_timeout(700)
                    shot("2027-section-five-parts")

                # 2. Fixture mode: bill-linking path.
                page.goto(f"{public}/legislation/2027/?fixture=1#p27-6-3")
                page.wait_for_timeout(500)
                expect(page.locator(".fixture-banner")).to_have_count(0)
                expect(page.locator("#p27-6-3")).not_to_contain_text("TEST 1")
                assert not private_requests, private_requests
                page.goto(f"{review}/legislation/2027/?fixture=1#p27-6-3")
                expect(page.locator(".fixture-banner").first).to_be_visible()
                expect(page.locator("#p27-6-3")).to_contain_text("TEST 1")
                expect(page.locator("#p27-6-3")).to_contain_text("TEST 2")
                expect(page.locator("#p27-6-3")).to_contain_text("Next confirmed deadline")
                past = page.locator('#p27-6-3 [data-part="past-testimony"]')
                expect(past).to_contain_text("TEST AUTHOR")
                expect(past).not_to_contain_text("TEST AUTHOR 2")
                expect(page.locator("#bill-lists")).to_contain_text("TEST FIXTURE")
                expect(page.locator("#bill-lists")).to_contain_text("Proposals:")
                shot("2027-fixture-bill-path")
                page.select_option("#p-status", "bill_filed")
                expect(page.locator("#p-table tbody tr")).to_have_count(1)
                page.select_option("#p-status", "in_substitute")
                expect(page.locator("#p-table tbody tr")).to_have_count(2)

                # 3. Local review extension (only when _local-review/review.js exists on this computer).
                if LOCAL_REVIEW.exists():
                    page.goto(f"{review}/legislation/2027/#p27-6-3")
                    expect(page.locator(".local-review-block")).to_have_count(16)
                    block = page.locator("#p27-6-3 .local-review-block")
                    btns = block.locator("button")
                    assert btns.count() >= 1
                    btns.first.click()
                    pre = block.locator("pre").first
                    expect(pre).to_be_visible()
                    assert len(pre.inner_text()) > 200 and "not found" not in pre.inner_text()[:40]
                    shot("2027-review-local-extension")

                # 4. Testimony builder: no-bill policy statement, written and two-minute.
                page.goto(f"{public}/legislation/?start=proposal:p27-6-2#testimony-builder")
                out = page.locator("#builder-output")
                expect(out).to_have_value(re.compile("Policy statement: Resident room window standards"))
                expect(out).to_have_value(re.compile("No bill number has been identified"))
                text = out.input_value()
                assert not re.search(r"Re: (HB|SB) \d", text), "no invented bill citation"
                assert "[Add a resident impact statement" in text
                page.select_option("#builder-position", "support_changes")
                page.fill("#builder-impact", "[TEST INPUT] Impact text typed by the user.")
                page.fill("#builder-ask", "[TEST INPUT] Ask typed by the user.")
                expect(out).to_have_value(re.compile("Position: Support with changes"))
                expect(out).to_have_value(re.compile(r"\[TEST INPUT\] Impact text typed by the user."))
                expect(out).to_have_value(re.compile(r"Sources\n\[1\]"))
                page.locator("#builder-output").scroll_into_view_if_needed()
                shot("builder-written-policy-statement")
                with page.expect_download() as dl:
                    page.click("#builder-download")
                assert dl.value.suggested_filename.startswith("testimony-written-")
                page.select_option("#builder-format", "oral")
                expect(out).to_have_value(re.compile("does not yet have a bill number"))
                words = len(out.input_value().split())
                assert words < 330, words
                shot("builder-two-minute")
                with page.expect_download() as dl:
                    page.click("#builder-download")
                assert dl.value.suggested_filename.startswith("testimony-two-minute-")
                # every no-bill proposal produces a policy statement, written and two-minute
                for pid in ids:
                    page.goto(f"{public}/legislation/?start=proposal:{pid}#testimony-builder")
                    expect(out).to_have_value(re.compile("No bill number has been identified"))
                    v = out.input_value()
                    assert "Re: Policy statement:" in v and not re.search(r"Re: (HB|SB) \d", v), pid
                    page.select_option("#builder-format", "oral")
                    expect(out).to_have_value(re.compile("does not yet have a bill number"))
                    assert len(out.input_value().split()) < 360, (pid, len(out.input_value().split()))
                # real verified past testimony offered in the builder (public mode, no fixture)
                page.goto(f"{public}/legislation/?start=proposal:p27-6-3#testimony-builder")
                hist = page.locator("#builder-history input")
                expect(hist).to_have_count(sum(1 for e in tmy_by["p27-6-3"] if e["verification"] == "verified"))
                hist.first.check()
                expect(out).to_have_value(re.compile("Historical references \\(past testimony, public record\\)"))
                expect(out).to_have_value(re.compile(r"HB 5300"))
                expect(out).to_have_value(re.compile("No bill number has been identified"))
                shot("builder-real-history")
                # verified-bill path via the labeled fixture
                page.goto(f"{review}/legislation/?fixture=1&start=proposal:p27-6-3#testimony-builder")
                hist = page.locator("#builder-history input")
                expect(hist).to_have_count(1)
                hist.first.check()
                expect(out).to_have_value(re.compile("Historical references \\(past testimony, public record\\)"))
                expect(out).to_have_value(re.compile("TEST FIXTURE: not a real bill"))
                expect(out).to_have_value(re.compile(r"Re: TEST 1 \(2027\)"))
                expect(out).to_have_value(re.compile("To the Joint Committee on Aging"))
                shot("builder-fixture-bill")

                # 5. Regressions: legislation home, 2026 and law views.
                page.goto(f"{public}/legislation/#topic-dignity_autonomy")
                expect(page.locator("#topic-dignity_autonomy")).to_be_visible()
                expect(page.locator("#topic-dignity_autonomy")).to_contain_text("2027 proposals in this topic")
                expect(page.locator("#current-bills")).to_contain_text("2027 proposal 6.3")
                expect(page.locator("#threads")).to_contain_text("2027 proposal 6.1")
                page.focus("#tab-dignity_autonomy")
                page.keyboard.press("ArrowRight")
                assert page.evaluate("document.activeElement.getAttribute('role')") == "tab"
                expect(page.locator("#acts-table")).to_contain_text("PA 24-141")
                shot("legislation-home")
                page.goto(f"{public}/legislation/2026/")
                expect(page.locator("#result-note")).to_have_text("131 of 131 bills shown.")
                expect(page.locator(".fixture-banner")).to_have_count(0)
                shot("legislation-2026")
                page.goto(f"{public}/legislation/law/#ct-cgs-19a-537a-intro")
                expect(page.locator("#ct-cgs-19a-537a-intro")).to_be_visible()
                shot("legislation-law")
                if width == 1280:
                    check_links(page, public, links_report)
                assert not errors, errors
                assert not [u for u in private_requests if "127.0.0.2" in u], private_requests
                ctx.close()
            browser.close()
    print("Browser check OK at 390 and 1280" + (" (local review extension present)" if LOCAL_REVIEW.exists() else " (no local review files)"))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--channel", default=None, help="e.g. msedge; default bundled Chromium")
    ap.add_argument("--shots", type=Path, default=None, help="folder for screenshots")
    ap.add_argument("--links-report", type=Path, default=None, help="write the link inventory as JSON")
    a = ap.parse_args()
    if a.shots:
        a.shots.mkdir(parents=True, exist_ok=True)
    run(a.channel, a.shots, a.links_report)
