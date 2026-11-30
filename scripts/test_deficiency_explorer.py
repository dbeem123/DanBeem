"""Verify the Connecticut citation pivot against the public CMS source records.

Run with python scripts/test_deficiency_explorer.py. Install Playwright and its
Chromium browser to run browser checks, or use --data-only for source parity.
"""

import argparse
from collections import Counter
import csv
from datetime import date
import json
import mimetypes
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit


ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost"
PAGE = ORIGIN + "/staffing/tools/deficiency-explorer.html"
PIVOT_DATA = "nursing_home_deficiency_pivot_ct.json"


def load_data(filename):
    return json.loads((ROOT / "data" / filename).read_text(encoding="utf-8"))


def read_source_citations():
    fields = {
        "ccn": "ccn",
        "date": "survey_date",
        "tag": "deficiency_code",
        "category": "deficiency_category",
        "severity": "scope_severity_code",
        "complaint": "complaint_deficiency",
        "standard": "standard_deficiency",
        "correction_date": "correction_date",
    }
    citations = []
    for kind in ("health", "fire_safety"):
        rows = load_data(f"nursing_home_{kind}_deficiencies_ct.json")["deficiencies"]
        for row in rows:
            citation = {target: row[source] for target, source in fields.items()}
            citation.update(type=kind, record_id=row["source_row_hash"][:16])
            citations.append(citation)
    return citations


def verify_data():
    source = read_source_citations()
    pivot = load_data(PIVOT_DATA)
    fields = tuple(source[0])
    expected = Counter(tuple(row[name] for name in fields) for row in source)
    actual = Counter(tuple(row[name] for name in fields) for row in pivot["citations"])
    assert actual == expected, (
        f"Missing or changed rows: {sum((expected - actual).values())}. "
        f"Unexpected rows: {sum((actual - expected).values())}."
    )
    assert {row["ccn"] for row in source} <= set(pivot["facilities"])
    assert {row["tag"] for row in source} <= set(pivot["tags"])
    print(f"PASS citation-by-citation parity for {len(source):,} public CMS rows")
    verify_periods(pivot["citations"])
    return source


def verify_periods(citations):
    cmi = load_data("ct_facility_cmi_2025q1.json")
    cmi_joins = 0
    for citation in citations:
        survey = date.fromisoformat(citation["date"])
        quarter = f"{survey.year}Q{(survey.month + 2) // 3}"
        if citation["staffing_band"] is not None:
            assert citation["staffing_period"] == quarter, citation
        if citation["financial_band"] is not None:
            start, end = citation["financial_period"].split(" to ")
            assert date.fromisoformat(start) <= survey <= date.fromisoformat(end), citation
        cmi_source = cmi["facilities"].get(citation["ccn"], {})
        expected_cmi = cmi_source.get("total_cmi") if quarter == cmi["period"] else None
        assert citation["total_cmi"] == expected_cmi, citation
        if expected_cmi is None:
            assert citation["cmi_band"] is None and citation["cmi_period"] is None, citation
        else:
            assert citation["cmi_period"] == cmi["period"], citation
            bands = ("Under 1.00", "1.00 to under 1.20", "1.20 to under 1.40", "1.40 or more")
            band_index = sum(expected_cmi >= bound for bound in (1.0, 1.2, 1.4))
            assert citation["cmi_band"] == bands[band_index], citation
            cmi_joins += 1
    assert cmi_joins
    print(f"PASS survey-date staffing and financial periods, including {cmi_joins:,} DSS CMI joins")


def serve_file(route):
    url = urlsplit(route.request.url)
    if url.netloc != "localhost":
        route.abort()
        return
    candidate = (ROOT / url.path.lstrip("/")).resolve()
    if candidate.is_dir():
        candidate /= "index.html"
    if not candidate.is_relative_to(ROOT) or not candidate.is_file():
        route.fulfill(status=404, body="File not found")
        return
    content_type, _ = mimetypes.guess_type(candidate)
    route.fulfill(path=candidate, content_type=content_type or "application/octet-stream")


def visit(page, **query):
    url = f"{PAGE}?{urlencode(query)}" if query else PAGE
    response = page.goto(url, wait_until="domcontentloaded")
    assert response is not None and response.ok
    page.locator("#pivot-table button[data-row][data-column]").first.wait_for()


def count_from_button(button):
    return int(button.inner_text().strip().replace(",", ""))


def download_csv(page, button):
    with page.expect_download() as download_event:
        page.locator(button).click()
    download = download_event.value
    assert download.suggested_filename.endswith(".csv")
    with download.path().open(encoding="utf-8-sig", newline="") as exported:
        return list(csv.reader(exported))


def verify_browser(source, channel):
    from playwright.sync_api import sync_playwright

    tag, year = "F-0684", "2024"
    subset = [row for row in source if row["tag"] == tag and row["date"][:4] == year]
    citations = len(subset)
    facilities = len({row["ccn"] for row in subset})
    assert citations > facilities > 0, "Test fixture must distinguish citations and facilities"
    selector = f'#pivot-table button[data-row="{tag}"][data-column="{year}"]'

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=channel)
        desktop = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        desktop.route("**/*", serve_file)
        desktop.add_init_script("""
            Object.defineProperty(navigator, 'clipboard', {
                value: {writeText: async text => { window.copiedURL = text; }}
            });
        """)
        page = desktop.new_page()
        page.set_default_timeout(12000)
        errors = []
        failures = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("response", lambda response: failures.append(response.url)
                if response.url.startswith(ORIGIN) and response.status >= 400
                and not response.url.endswith("favicon.ico") else None)

        visit(page, tag=tag)
        cell = page.locator(selector)
        assert count_from_button(cell) == citations
        page.locator("#pivot-metric").select_option("facilities")
        assert count_from_button(cell) == facilities
        cell.click()
        page.locator("#pivot-details a[href*='ccn=']").first.wait_for()
        selected = parse_qs(urlsplit(page.url).query)
        assert selected["selectedRow"] == [tag] and selected["selectedColumn"] == [year], selected
        print(f"PASS desktop pivot counts, citation drilldown, and selected URL state ({citations} rows, {facilities} distinct CCNs)")

        page.locator("#pivot-copy").click()
        page.wait_for_function("Boolean(window.copiedURL)")
        shared = page.evaluate("window.copiedURL")
        assert parse_qs(urlsplit(shared).query) == selected
        print("PASS the copy control writes the selected share URL")

        header, *rows = download_csv(page, "#pivot-export")
        assert "Distinct cited facilities" in header[0]
        expected_cell = next(row for row in rows if row[0] == tag)
        assert expected_cell[header.index(year)] == str(facilities)
        header, *rows = download_csv(page, "#pivot-export-records")
        indexes = [header.index(name) for name in ("CCN", "Survey date", "Tag", "Record ID")]
        assert Counter(tuple(row[index] for index in indexes) for row in rows) == Counter(
            (row["ccn"], row["date"], row["tag"], row["record_id"]) for row in subset
        )
        print("PASS both CSV exports match source counts and full citation records")

        page.locator("#pivot-apply-cell").click()
        assert parse_qs(urlsplit(page.url).query)["group"] == [f"{'tag'}:{tag}", f"{'year'}:{year}"]
        assert f"{citations} citations across {facilities} facilities" in page.locator("#pivot-summary").inner_text()

        fire_complaints = [row for row in source if row["type"] == "fire_safety" and row["complaint"]]
        visit(page, type="fire_safety", trigger="complaint", rows="severity", columns="none")
        total = page.locator('#pivot-table button[data-row="__total__"][data-column="__total__"]')
        assert count_from_button(total) == len(fire_complaints)
        severity_d = page.locator('#pivot-table button[data-row="D"][data-column="__total__"]')
        assert count_from_button(severity_d) == sum(row["severity"] == "D" for row in fire_complaints)
        page.locator("#pivot-tag").select_option(tag)
        assert page.locator("#pivot-table-wrap").is_hidden()
        assert page.locator("#pivot-export").is_disabled()
        assert "No citations" in page.locator("#pivot-summary").inner_text()
        print("PASS cell filters, combined inspection filters, alternate axes, and empty state")
        assert not errors and not failures, (errors, failures)

        mobile = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        mobile.route("**/*", serve_file)
        phone = mobile.new_page()
        phone.set_default_timeout(12000)
        phone.on("pageerror", lambda error: errors.append(str(error)))
        phone.goto(shared, wait_until="domcontentloaded")
        phone.locator("#pivot-details a[href*='ccn=']").first.wait_for()
        assert phone.locator("#pivot-metric").input_value() == "facilities"
        assert count_from_button(phone.locator(selector)) == facilities
        assert phone.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        assert not errors, errors
        print("PASS phone restores the shared metric and drilldown without document overflow")
        lookup = load_data("nursing_home_deficiency_map_ct.json")["facilities"]
        town = "Canton"
        matches = [row for row in source if lookup.get(row["ccn"], {}).get("municipality") == town]
        phone.goto(PAGE + "?metric=facilities", wait_until="domcontentloaded")
        phone.locator("#pivot-map-town option[value=Canton]").wait_for(state="attached")
        assert phone.locator("#pivot-map path").count() == 169
        mark = phone.locator("#pivot-map path").filter(has=phone.locator("title", has_text="Canton ·"))
        assert int(mark.get_attribute("data-count")) == len({row["ccn"] for row in matches})
        phone.locator("#pivot-map-town").select_option(town)
        assert len(matches) == int(phone.locator("#pivot-detail-summary").inner_text().split()[0].replace(",", ""))
        assert "selectedRow=Canton" in phone.url
        phone.reload()
        phone.locator("#pivot-details").wait_for()
        assert phone.locator("#pivot-map-town").input_value() == town
        print("PASS all 169 municipality shapes, mapped facility count, mobile selection, and shared drilldown")
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-only", action="store_true")
    parser.add_argument("--channel", help="Optional Playwright Chromium channel, such as msedge")
    options = parser.parse_args()
    raw_citations = verify_data()
    if not options.data_only:
        verify_browser(raw_citations, options.channel)
