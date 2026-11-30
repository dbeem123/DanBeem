"""Build the Connecticut deficiency pivot from published CMS and DSS extracts."""
from collections import defaultdict
from datetime import date, datetime
import json
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
API = ROOT / "api" / "v1"
DATA = ROOT / "data"
OUT = DATA / "nursing_home_deficiency_pivot_ct.json"
SOURCE_KEYS = {
    "health": "cms_health_citations",
    "fire_safety": "cms_fire_safety",
    "staffing": "cms_pbj",
    "case_mix": "cms_provider_info",
    "financials": "dss_cost_reports",
    "ownership": "cms_all_owners",
    "ownership_changes": "cms_chow",
    "management": "management_companies",
    "roster": "site_roster",
}
DEFINITIONS = {
    "city": "City in the site's CMS Certification Number (CCN) facility roster. This is a directory location.",
    "owner": (
        "Direct ownership interests reported to CMS, using survey months strictly between "
        "the first and last releases that list each owner and on or after the reported association date. "
        "CMS release ranges summarize observations and may contain gaps. Attribution stops at a "
        "reported change of ownership after that association began. A citation can have multiple "
        "documented direct owners. Missing records or uncertain overlap at release boundaries are "
        "grouped as unknown."
    ),
    "manager": (
        "A single organization reported with a dated management association covering the survey "
        "date, through its last observed listing or the latest archive release. Missing and "
        "overlapping management records are grouped as unknown."
    ),
    "staffing_band": (
        "CMS Payroll-Based Journal reported total nursing hours per resident day compared with "
        "the statewide median for the same survey calendar quarter."
    ),
    "financial_band": (
        "Positive, zero, or negative as-filed nursing home operating margin in the single "
        "validated, CCN-confirmed DSS cost report whose exact dates cover the survey."
    ),
    "spending_band": (
        "As-filed total expenses per resident day in the single validated, CCN-confirmed DSS "
        "cost report whose exact dates cover the survey. The reported amount covers all payers."
    ),
    "case_mix_band": (
        "CMS case-mix expected total nursing hours per resident day from Provider Information "
        "published by the survey date in the same calendar quarter. The available October 2026 "
        "snapshot falls after this citation window. Historical CMS expected staffing is unavailable."
    ),
    "cmi_band": (
        "Connecticut DSS Average Total Case Mix Index (CMI) grouped by score. The facility workbook "
        "covers 2025 Q1, so values are available only for surveys in that calendar quarter with a "
        "confirmed facility crosswalk. Facility CMI is reported case mix rather than expected staffing."
    ),
}


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def quarter(day):
    return f"{day[:4]}Q{(int(day[5:7]) - 1) // 3 + 1}"


def iso_date(value):
    if not value:
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        try:
            return datetime.strptime(value, "%m/%d/%Y").date().isoformat()
        except ValueError:
            return None


def sole_name(names):
    unique = {name.casefold(): name for name in names if name}
    return next(iter(unique.values())) if len(unique) == 1 else None


def owners_on(day, ownership):
    month = day[:7]
    names = []
    uncertain = []
    change_dates = [
        change_day
        for row in ownership["changes_of_ownership"]
        if (change_day := iso_date(row.get("effective_date")))
    ]
    for row in ownership["cms_ownership_and_control"]:
        if row["cms_role_verbatim"] not in (
            "5% Or Greater Direct Ownership Interest", "Direct Ownership Interest"
        ) or row["verification"] != "source_record":
            continue
        start = iso_date(row.get("association_date"))
        first = row.get("first_seen_release")
        last = row.get("last_seen_release")
        if not (start and first and last and start <= day and first <= month <= last):
            continue
        if any(start < changed <= day for changed in change_dates):
            continue
        if first < month < last:
            names.append(row.get("entity_name"))
        else:
            uncertain.append(row.get("entity_name"))
    confirmed_names = {name.casefold(): name for name in names if name}
    if any(name and name.casefold() not in confirmed_names for name in uncertain):
        return None
    return sorted(confirmed_names.values(), key=str.casefold) or None


def manager_on(day, ownership, latest_release):
    names = []
    uncertain = []
    for row in ownership["management_companies"]:
        start = iso_date(row.get("start"))
        end = latest_release if row["current"] else iso_date(row.get("end"))
        first_absent = iso_date(row.get("ended_before"))
        if row["verification"] != "source_record" or not (start and end and start <= day):
            continue
        name = row.get("company_name")
        if day <= end:
            names.append(name)
        elif first_absent and day < first_absent:
            uncertain.append(name)
    if not names:
        return None
    return sole_name(names + uncertain)


def staffing_on(day, quarters):
    period = quarter(day)
    row = quarters.get(period, {})
    hours = row.get("total_nurse_hprd")
    median = row.get("statewide_median_total_nurse_hprd")
    if hours is None or median is None:
        return None, None
    direction = "Below" if hours < median else "Above" if hours > median else "At"
    return f"{direction} statewide median", period


def report_on(day, reports):
    matched = [
        row for start, end, row in reports
        if start <= day <= end
    ]
    if len(matched) == 1 and matched[0]["data_quality"]["status"] == "validated":
        return matched[0]
    return {}


def financial_on(row):
    margin = row.get("operating_margin_nursing_home")
    if margin is None:
        return None, None
    if "operating_margin_nursing_home" in row["data_quality"].get("unusable_fields", {}):
        return None, None
    band = "Negative margin" if margin < 0 else "Positive margin" if margin > 0 else "Break-even"
    return band, f"{row['period_start']} to {row['period_end']}"


def spending_on(row):
    expenses = row.get("expenses_per_resident_day")
    if expenses is None:
        return None, None, None
    if "expenses_per_resident_day" in row["data_quality"].get("unusable_fields", {}):
        return None, None, None
    if expenses < 300:
        band = "Under $300"
    elif expenses < 400:
        band = "$300 to under $400"
    elif expenses < 500:
        band = "$400 to under $500"
    else:
        band = "$500 or more"
    return band, f"{row['period_start']} to {row['period_end']}", expenses


def case_mix_on(day, snapshot, expected_hours):
    period = quarter(day)
    if expected_hours is None or not snapshot or day < snapshot or period != quarter(snapshot):
        return None, None, None
    if expected_hours < 3:
        band = "Under 3 HPRD"
    elif expected_hours < 4:
        band = "3 to under 4 HPRD"
    else:
        band = "4 HPRD or more"
    return band, period, expected_hours


def cmi_on(ccn, day, cmi):
    period = cmi["period"]
    if quarter(day) != period:
        return None, None, None
    value = cmi["facilities"].get(ccn, {}).get("total_cmi")
    if value is None:
        return None, None, None
    if value < 1:
        band = "Under 1.00"
    elif value < 1.2:
        band = "1.00 to under 1.20"
    elif value < 1.4:
        band = "1.20 to under 1.40"
    else:
        band = "1.40 or more"
    return band, period, value


def load_context(ccn):
    root = API / "facilities" / ccn
    ownership = load(root / "ownership.json")
    staffing = load(root / "staffing.json")
    financials = load(root / "financials.json")
    reports = []
    for row in financials["years"]:
        start = iso_date(row.get("period_start"))
        end = iso_date(row.get("period_end"))
        if start and end and row["match_to_ccn"] == "confirmed":
            reports.append((start, end, row))
    return (
        ownership,
        {row["quarter"]: row for row in staffing["quarters"]},
        reports,
        (staffing.get("case_mix_expected_hprd_cms") or {}).get("case_mix_total_nurse_hprd"),
    )


def build():
    index = load(API / "index.json")
    roster = load(API / "facilities.json")
    cmi = load(DATA / "ct_facility_cmi_2025q1.json")
    sources = {key: index["sources"][source]["url"] for key, source in SOURCE_KEYS.items()}
    sources["cmi"] = cmi["source_url"]
    facilities = {}
    for row in roster["facilities"]:
        ccn = row["ccn"]
        if not re.fullmatch(r"\d{6}", ccn) or ccn in facilities:
            raise ValueError(f"Invalid or repeated roster CCN {ccn}")
        facilities[ccn] = {"name": row["facility_name"], "city": row.get("city") or None}

    management_release = iso_date(index["data_as_of"]["management_companies"])
    snapshot = iso_date(index["data_as_of"]["cms_provider_info"])
    context = {ccn: load_context(ccn) for ccn in facilities}
    coverage = {}
    citations = []
    tags = {}
    for citation_type in ("health", "fire_safety"):
        source = load(DATA / f"nursing_home_{citation_type}_deficiencies_ct.json")
        rows = source["deficiencies"]
        dates = []
        for row in rows:
            ccn = row["ccn"]
            day = row["survey_date"]
            tag = row["deficiency_code"]
            dates.append(day)
            description = row.get("deficiency_description")
            if description:
                previous = tags.setdefault(tag, description)
                if previous != description:
                    raise ValueError(f"Different descriptions for {tag} in the citation sources")

            ownership, quarters, reports, expected_hours = context[ccn]
            staffing_band, staffing_period = staffing_on(day, quarters)
            report = report_on(day, reports)
            financial_band, financial_period = financial_on(report)
            spending_band, spending_period, expenses_per_resident_day = spending_on(report)
            case_mix_band, case_mix_period, case_mix_expected_hprd = case_mix_on(day, snapshot, expected_hours)
            cmi_band, cmi_period, total_cmi = cmi_on(ccn, day, cmi)
            owners = owners_on(day, ownership)
            citations.append({
                "ccn": ccn,
                "date": day,
                "type": citation_type,
                "tag": tag,
                "category": row.get("deficiency_category"),
                "severity": row.get("scope_severity_code"),
                "complaint": row.get("complaint_deficiency"),
                "standard": row.get("standard_deficiency"),
                "correction_date": row.get("correction_date"),
                "record_id": row["source_row_hash"][:16],
                "owner": owners[0] if owners and len(owners) == 1 else None,
                "owners": owners,
                "manager": manager_on(day, ownership, management_release),
                "staffing_band": staffing_band,
                "staffing_period": staffing_period,
                "financial_band": financial_band,
                "financial_period": financial_period,
                "spending_band": spending_band,
                "spending_period": spending_period,
                "expenses_per_resident_day": expenses_per_resident_day,
                "case_mix_band": case_mix_band,
                "case_mix_period": case_mix_period,
                "case_mix_expected_hprd": case_mix_expected_hprd,
                "cmi_band": cmi_band,
                "cmi_period": cmi_period,
                "total_cmi": total_cmi,
            })
        coverage[citation_type] = {
            "first_date": min(dates, default=None),
            "last_date": max(dates, default=None),
            "count": len(rows),
            "as_of": source["metadata"]["acquired_date"],
        }
    citations.sort(key=lambda row: row["record_id"])
    citations.sort(key=lambda row: row["date"], reverse=True)
    return {
        "schema_version": "1.0",
        "sources": sources,
        "coverage": coverage,
        "definitions": DEFINITIONS,
        "facilities": facilities,
        "tags": dict(sorted(tags.items())),
        "citations": citations,
    }


def main():
    payload = build()
    citations = payload.pop("citations")
    header = json.dumps(payload, ensure_ascii=False, indent=2)
    with OUT.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(header[:-2] + ',\n  "citations": [\n')
        for number, citation in enumerate(citations):
            if number:
                handle.write(",\n")
            handle.write("    " + json.dumps(citation, ensure_ascii=False, separators=(",", ":")))
        handle.write("\n  ]\n}\n")
    print(f"Wrote {len(citations):,} citation rows to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
