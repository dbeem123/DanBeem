"""Reproduce Q2 2026 CT facility-quarter staffing distributions and CY2025 survey counts.
Pass the November 2026 CMS Health Deficiencies CSV followed by all CT PBJ API JSON pages.
PBJ dataset e94f581f-9328-48e4-8ebc-52e3748d2a1c, filter STATE=CT, size 5000,
offset 0, 5000, ... until empty. Outputs statewide aggregates only.
"""
import csv
import json
import sys
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path
from statistics import median, quantiles

RN = ["Hrs_RNDON", "Hrs_RNadmin", "Hrs_RN"]
NURSES = RN + ["Hrs_LPNadmin", "Hrs_LPN", "Hrs_CNA", "Hrs_NAtrn", "Hrs_MedAide"]


def staffing(pages):
    sums = defaultdict(lambda: [0, Decimal(0), Decimal(0)])
    seen = set()
    eligible = 0
    for path in pages:
        for row in json.loads(Path(path).read_text(encoding="utf-8-sig")):
            key = row["PROVNUM"], row["WorkDate"]
            if key in seen or row["STATE"] != "CT" or row["CY_Qtr"] != "2026Q2":
                raise ValueError("Unexpected duplicate, state or quarter")
            seen.add(key)
            if any(row[k] in (None, "") for k in ["MDScensus", *NURSES]):
                continue
            census = int(row["MDScensus"])
            hours = [Decimal(row[k]) for k in NURSES]
            if census <= 0 or min(hours) < 0:
                continue
            totals = sums[key[0]]
            totals[0] += census
            totals[1] += sum(hours)
            totals[2] += sum(hours[:3])
            eligible += 1
    result = dict(homes=len(sums), reported_days=len(seen), eligible_days=eligible,
                  resident_days=sum(s[0] for s in sums.values()))
    for name, column, reference in [("total", 1, 4), ("rn", 2, Decimal("0.75"))]:
        rates = [s[column] / s[0] for s in sums.values()]
        quartiles = quantiles(rates, n=4, method="inclusive")
        result[name] = dict(p25=round(float(quartiles[0]), 3), median=round(float(median(rates)), 3),
                            p75=round(float(quartiles[2]), 3), below=sum(r < reference for r in rates))
    return result


def citations(path):
    counts = Counter()
    homes = set()
    with open(path, newline="", encoding="utf-8-sig") as handle:
        for row in csv.DictReader(handle):
            if row["State"] == "CT" and row["Survey Date"].startswith("2025-"):
                counts[row["Scope Severity Code"]] += 1
                homes.add(row["CMS Certification Number (CCN)"])
    return dict(total=sum(counts.values()), cited_homes=len(homes),
                harm=sum(counts[x] for x in "GHI"), jeopardy=sum(counts[x] for x in "JKL"),
                severity=dict(sorted(counts.items())))


if __name__ == "__main__":
    print(json.dumps(dict(staffing=staffing(sys.argv[2:]), citations=citations(sys.argv[1])), indent=2))
