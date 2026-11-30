"""Build the facility CMI lookup from the CT DSS 2025 Q1 Final public workbook.

Usage: python scripts/build_ct_facility_cmi.py path/to/downloaded.xlsx
The output records the download URL, workbook digest and source row for each join.
"""
import argparse
import hashlib
import json
import re
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
URL = "https://portal.ct.gov/dss/-/media/departments-and-agencies/dss/medicaid-nursing-home-reimbursement/facility-cmi-averages_q1_2025_final.xlsx"
DIGEST = "ccd19a6ea3c5e4a549438a8a0a25593a36b0129bbdee88280b761da4ecba68e0"
NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def normalize(name):
    return " ".join(re.findall(r"[A-Z0-9]+", name.upper().replace("&", " AND ")))


def build(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != DIGEST:
        raise ValueError("Workbook differs from the verified 2025 Q1 Final source")
    names = defaultdict(set)
    for profile in sorted((ROOT / "api/v1/facilities").glob("*/profile.json")):
        identity = json.loads(profile.read_bytes())["identity"]
        for key in ("facility_name", "doing_business_as_cms_enrollment"):
            if identity.get(key):
                names[normalize(identity[key])].add(profile.parent.name)
    candidates = []
    with ZipFile(path) as book:
        strings = ["".join(item.itertext()) for item in ET.fromstring(book.read("xl/sharedStrings.xml"))]
        for row in ET.fromstring(book.read("xl/worksheets/sheet1.xml")).findall(".//x:row", NS):
            cells = {}
            for cell in row.findall("x:c", NS):
                value = cell.findtext("x:v", None, NS)
                if value is not None:
                    cells[re.sub(r"[0-9]", "", cell.get("r"))] = strings[int(value)] if cell.get("t") == "s" else value
            if not cells.get("A", "").isdigit() or not cells.get("B") or not cells.get("R"):
                continue
            matched = names.get(normalize(cells["B"]), set())
            ccn = next(iter(matched)) if len(matched) == 1 else None
            candidates.append((ccn, {"provider_name": cells["B"], "provider_number": cells["A"],
                                      "source_row": int(row.get("r")), "total_cmi": round(float(cells["R"]), 4)}))
    counts = Counter(ccn for ccn, _ in candidates)
    facilities = {ccn: record for ccn, record in candidates if ccn and counts[ccn] == 1}
    if not facilities:
        raise ValueError("No uniquely matched facilities")
    result = {"source_url": URL, "sha256": DIGEST, "period": "2025Q1", "source_column": "R (Average Total CMI)",
              "match_method": "Unique exact facility or DBA name after case, punctuation and ampersand normalization. Duplicate matches excluded.",
              "source_rows": len(candidates), "matched_facilities": len(facilities), "facilities": facilities}
    (ROOT / "data/ct_facility_cmi_2025q1.json").write_bytes((json.dumps(result, indent=2) + "\n").encode())
    print(f"{len(facilities)} uniquely matched facilities from {len(candidates)} DSS rows")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    build(parser.parse_args().workbook)
