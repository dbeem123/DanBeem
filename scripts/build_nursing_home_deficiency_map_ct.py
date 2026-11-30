"""Build the Connecticut deficiency map's CCN to municipality lookup."""
from argparse import ArgumentParser
import csv
from hashlib import sha256
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
GEOJSON_NAME = "ct_municipalities_169.geojson"
PROVIDER_INFO_URL = "https://data.cms.gov/provider-data/dataset/4pq5-n9py"
NORTH_CANAAN_SOURCE = (
    "https://portal.ct.gov/dss/-/media/departments-and-agencies/dss/"
    "medicaid-nursing-home-reimbursement/2024-annual-report---geer-nursing-and-rehab-center.pdf"
)
CONFIRMED_POSTAL_CITY_CONFLICTS = {
    "075202": {"municipality": "North Canaan", "url": NORTH_CANAAN_SOURCE},
}


def city_key(name):
    return (name or "").strip().casefold()


def in_ring(x, y, ring):
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if (y1 > y) != (y2 > y) and x < x1 + (x2 - x1) * (y - y1) / (y2 - y1):
            inside = not inside
    return inside


def in_polygon(x, y, polygon):
    outer, *holes = polygon
    return in_ring(x, y, outer) and not any(in_ring(x, y, ring) for ring in holes)


def polygons(geometry):
    if geometry["type"] == "Polygon":
        return [geometry["coordinates"]]
    if geometry["type"] == "MultiPolygon":
        return geometry["coordinates"]
    raise ValueError(f"Unsupported municipality geometry {geometry['type']}")


def build(provider_info):
    boundaries = json.loads((DATA / GEOJSON_NAME).read_bytes())["features"]
    by_name = {city_key(feature["properties"]["name"]): feature for feature in boundaries}
    roster = json.loads((ROOT / "api/v1/facilities.json").read_bytes())["facilities"]
    cms_rows = {}
    with provider_info.open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            if row["State"] != "CT":
                continue
            ccn = row["CMS Certification Number (CCN)"]
            if ccn in cms_rows:
                raise ValueError(f"Repeated Connecticut CMS CCN {ccn}")
            cms_rows[ccn] = row
    facilities = {}
    unmapped = {}
    for row in roster:
        ccn = row["ccn"]
        cms = cms_rows.get(ccn)
        evidence = CONFIRMED_POSTAL_CITY_CONFLICTS.get(ccn)
        city = city_key(row["city"])
        exact_match = by_name.get(city)
        label_municipality = exact_match["properties"]["name"] if exact_match else None
        latitude, longitude, coordinate_municipality = None, None, None
        if cms and city != city_key(cms["City/Town"]):
            unmapped[ccn] = "Facility directory and CMS city labels differ."
            continue
        if cms and not cms["Geocoding Footnote"].strip() and cms["Latitude"] and cms["Longitude"]:
            latitude, longitude = float(cms["Latitude"]), float(cms["Longitude"])
            matches = [
                feature["properties"]["name"] for feature in boundaries
                if any(in_polygon(longitude, latitude, polygon) for polygon in polygons(feature["geometry"]))
            ]
            if len(matches) != 1:
                unmapped[ccn] = "CMS point does not resolve to one map polygon."
                continue
            coordinate_municipality = matches[0]
        if evidence:
            if coordinate_municipality != evidence["municipality"]:
                raise ValueError(f"Coordinate and independent evidence disagree for {ccn}")
            municipality, method = coordinate_municipality, "cms_point_corroborated"
        elif coordinate_municipality:
            if label_municipality and label_municipality != coordinate_municipality:
                unmapped[ccn] = "CMS city label and point resolve to different municipalities."
                continue
            municipality, method = coordinate_municipality, "cms_point_in_polygon"
        elif label_municipality:
            municipality, method = label_municipality, "exact_directory_city"
        else:
            unmapped[ccn] = "No unflagged CMS point or exact municipal city label."
            continue
        facilities[ccn] = {
            "municipality": municipality,
            "match_method": method,
            "latitude": latitude,
            "longitude": longitude,
        }
        if evidence:
            facilities[ccn]["corroboration_url"] = evidence["url"]
    processing_dates = sorted({row["Processing Date"] for row in cms_rows.values()})
    return {
        "schema_version": "1.0",
        "sources": {
            "cms_provider_info": PROVIDER_INFO_URL,
            "boundaries": f"/data/{GEOJSON_NAME}",
            "facility_directory": "/api/v1/facilities.json",
        },
        "provider_info_filename": provider_info.name,
        "provider_info_sha256": sha256(provider_info.read_bytes()).hexdigest(),
        "provider_info_processing_dates": processing_dates,
        "method": (
            "Current directory locations for mapping historical citations. Exact CCN and matching city "
            "label in the CMS extract. An unflagged CMS point must lie within a single map polygon, "
            "and a conflict with an exact municipality label requires independent corroboration. "
            "Where CMS has no unflagged point, an exact directory city-to-municipality name match is used."
        ),
        "facilities": facilities,
        "unmapped": unmapped,
    }


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("provider_info", type=Path, help="Archived CMS Provider Information CSV")
    args = parser.parse_args()
    data = build(args.provider_info)
    out = DATA / "nursing_home_deficiency_map_ct.json"
    out.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(data['facilities'])} municipality matches to {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
