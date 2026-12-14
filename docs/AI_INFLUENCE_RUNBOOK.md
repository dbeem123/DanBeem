# AI Money & Influence: runbook

Section: `https://danbeem.xyz/ai-influence/`. This section stands on its own. It shares no navigation, scripts, styles or data with the Connecticut long-term care pages, the legislation hub, the staffing tools or BeemOps Studio.

## Files

| What | Where |
|---|---|
| Records (the source of truth, edited by hand) | `data/ai_influence/*.json` (one file per collection, with `meta.json` holding the vocabularies and methodology) |
| Public build (generated, never edited by hand) | `ai-influence/data/ai_influence.json`, `ai-influence/data/csv/*.csv`, `ai-influence/data/README.md` |
| Page | `ai-influence/index.html`, `ai-influence.js`, `ai-influence.css` |
| Validate and build | `scripts/build_ai_influence.py` |
| Source checker | `scripts/check_ai_influence_sources.py` |
| Tests | `scripts/test_ai_influence.py` (data, build and checker), `scripts/test_ai_influence_browser.js` (pages at 1280 and 390 px) |
| CI | `.github/workflows/ai-influence-validate.yml` runs on pull requests that touch this section. `.github/workflows/ai-influence-check.yml` is manual only; its weekly schedule is commented out |

## Add or change a record

1. Open the original document and note the URL, the page or section, and the document's own date.
2. Add the record to the right file in `data/ai_influence/`, using a new stable ID with the collection's prefix (`ent-`, `src-`, `bill-`, `mon-`, `lob-`, `pos-`, `evd-`, `hrm-`, `evt-`, `case-`, `gap-`). Never reuse or rename an ID. If a record is wrong, add `corrections` or `superseded_by` instead of deleting it.
3. Fill in `supports` and `does_not_support`. For money, set `status` to recommended, awarded, paid, estimated or undisclosed. Leave an unknown `amount` as `null` and give an `amount_note`. Never enter 0.
4. Add a line to `changes.json`.
5. Run `python3 scripts/build_ai_influence.py`. If the validator stops, fix the record. Do not loosen the check.
6. Run the tests:
   - `python3 -m unittest scripts/test_ai_influence.py`
   - `python3 -m http.server 8765` in a second terminal, then `node scripts/test_ai_influence_browser.js http://127.0.0.1:8765`

A new entity, source, bill or case needs no page change. The views, filters and deep links all come from the data.

Keep leads, tips, allegations and anything private out of this repository. Write up open questions in `gaps.json` instead.

## Check sources

```
python3 scripts/check_ai_influence_sources.py
```

The checker writes `report.md`, `proposed_changes.json` and `state.json` to `_review/ai_influence/<date>/`. That folder is git-ignored and is never published. The report sorts results into changed, could not check, checked (first fingerprint), no change found, and manual.

- Each source's `check.method` decides what the checker may do: `manual`, `link`, `page_fingerprint` (one public page, hashed, no content kept) or `lda_api` (the official LDA API, kept under its anonymous limit of 15 requests a minute).
- An automated method needs a `basis` explaining why that access is permitted.
- A source that blocks access, or that offers no permitted feed, stays `manual`.
- Copy `state.json` to `_review/ai_influence/state.json` so the next run can compare fingerprints.
- Apply only what holds up: update `checked_date` and `check_result` in `sources.json`, add records, add a `changes.json` line, then rebuild.

The GitHub Actions check uploads the same report as a run artifact. It starts without stored fingerprints, so every fingerprint shows as a first fingerprint.

## Publish and roll back

Publishing is a normal merge to `main`. GitHub Pages serves the repository root, so `/ai-influence/` goes live once the merge deploys. Rolling back means reverting that merge commit (`git revert -m 1 <merge-sha>`), then pushing.
