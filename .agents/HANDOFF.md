# Case Pivot handoff

## Current state

Open `dist/index.html` for the current app. `VERSION` tracks the release and is printed by the build.

SHA-256 is `f9d80ec91bbf7979e183673faad067b25b6e9a90cb1b9840dbb69dd07d2d43e0`. The build writes it to `dist/MANIFEST.sha256.json` under `index.html`.

The directory reorganization and removal of the displayed version were verified on 2026-12-10. The build and all seven test runners passed. Next work starts with the next change request.

## Goal

Group and inspect XSOAR cases quickly without platform permissions, API access, or an end-user CLI. Analysts currently correlate cases manually and announce related IDs in chat. The input comes from case-search response bodies copied from the browser or from the optional passive capture bookmarklet.

XSOAR receives risk-threshold cases via Splunk and can also receive direct detections. One underlying activity can produce separate host, user, and direct-detection cases. Shared fields are useful evidence, but shared values do not establish a common root cause.

## What is already implemented

- Plain JSON, CSV/TSV, base64, gzip, and gzip plus base64 import.
- Case-array selection, field mapping, last-record-wins ID deduplication, and separate loaded/reported totals.
- Trigger, contributing risk rule, entity, files, host, user, host plus user, hash, destination IP, and custom field pivots.
- Searchable dropdowns, field population counts and value previews, Shared fields view, and record field search.
- Exact matching, optional case folding, anchored time windows, group overlap accounting, and selectable Other cases.
- Normal paste and Load; each load replaces. Clear invalidates pending async imports and removes retained data from the UI.
- Case detail view, copy IDs and summaries, CSV export, optional user-configured case links.
- Passive capture bookmarklet in Help. It observes future searches in the user's session rather than making additional XSOAR requests.
- All case data remains in page memory. Local storage contains preferences and mapping overrides, not case snapshots.

## v3.3 changes

`pivot_engine.js` now decodes complete JSON objects and arrays stored inside string values. It preserves original fields and adds separate `@JSON[...]` paths. It projects XSOAR label type/value pairs into `@Label[...]` fields before decoding, rather than losing the label names in independent flattened arrays. Duplicate label types aggregate. Array tuple guards trace parsed paths to their original array ancestors.

`PivotCore.parsedFieldFor(field)` returns the derived JSON field path. `flattenRows()` returns rows, fields, and metadata containing decode counts, source paths, label names, invalid values, and bounds. Parsing is strict and bounded; malformed strings stay unchanged.

`pivot_evidence.js` validates complete reported filename values. If reported names are absent or invalid, it recovers exact literal filename spans from the mapped command line or the labeled Process Command Line sections in `CustomFields.threatdescription`. It skips parent/grandparent sections and the leading process token. It does not execute scripts, resolve variables, repair corrupt field strings, or scan generated summaries.

The recovered group contains one reported executable name and two literal workbook references. Source fragments that fail validation remain visible in the case record. Each recovered occurrence records its source field, section, exact offsets, and excerpt. Reported and referenced names appear separately in case details.

## Source files

| File | Purpose |
| --- | --- |
| `js/pivot_engine.js` | Import decoding, strict embedded JSON, label projection, mappings, times, grouping, CSV escaping |
| `js/pivot_evidence.js` | Conservative filename extraction and provenance |
| `js/pivot_ui.js` | App state, import flow, rendering, field discovery, Clear |
| `templates/case_pivot.template.html` | Page structure and embedded CSS |
| `VERSION` | Release version |
| `js/pivot_search_select.js` | Searchable select component |
| `css/pivot_search_select.css` | Search-select styles, already embedded in the current template |
| `js/pivot_field_stats.js` | Per-case populated and shared-value counts |
| `js/pivot_capture.js` | Passive capture bookmarklet |
| `scripts/build_pivot.py` | Assembles the standalone HTML from current sources |

## Test captures

The full suite uses private captures and their expected values in the Git-ignored `.local_samples/` directory. The public repository includes the tests.

| File | Contents |
| --- | --- |
| `.local_samples/raw/Pasted text(1).txt` | Latest gzip/base64 response: 14 rows, 14 unique IDs, reported total 14 |
| `.local_samples/current_capture_decoded.json` | Decoded version of the latest capture |
| `.local_samples/raw/Pasted text (2).txt` | Earlier gzip/base64 JSON response: 50 cases, reported total 117 |
| `.local_samples/sample_2.json` | Decoded earlier 50-case JSON |
| `.local_samples/raw/Pasted text.txt` | Earlier gzip/base64 CSV export: 12 cases |
| `.local_samples/sample_1.json` | Decoded CSV, despite the historical .json filename |
| `.local_samples/evidence_expectations.json` | Expected values for the private file evidence replay |
| `.local_samples/integration_expectations.json` | Expected values for the private standalone app replay and Clear field search |

The latest screenshot showed 19 cases, but that exact 19-case payload was not available. Do not claim it was tested. The broken pair is present in the available 14-case capture.

## Verification status

Run from the repository root. Both integration runners default to `dist/index.html`.

```sh
python3 scripts/build_pivot.py
node test/test_pivot_engine.cjs
node test/test_nested_json.cjs
node test/test_pivot_evidence.cjs
node test/test_pivot_capture.cjs
node test/test_pivot_field_stats.cjs
node test/test_pivot_integration.cjs
node test/test_pivot_clear_state.cjs --display --search --fields
```

- Engine: 46 checks passed.
- Embedded JSON: 13 checks passed.
- File evidence: 13 checks passed.
- Passive capture regression passed.
- Field statistics: six checks passed.
- Standalone app integration: nine checks passed.
- Clear state: 23 checks passed, including legacy import, searchable dropdowns, shared-field counts, and accounting.
- Both integration runners used a Node VM and DOM/event shim. Live browser rendering and clipboard permissions were untested.
- Current capture: 662 flattened fields, 278 physical JSON values decoded plus four nested values, 220 distinct label names, 14 invalid JSON-looking values preserved, zero decode-limit skips.
- Files on the current capture: two groups covering four unique cases, ten Other cases.
- Earlier JSON: 50 cases and all original timestamps preserved. Recovery adds a workbook match for a case lacking its filename field. Groups with explicit extensionless names stay intact.
- CSV: 12 cases and all original timestamps preserved.

`test/pivot_v3_3_regression_report.json` records the original delivery checksum and counts. New integration reports go to `.local_samples/pivot_regression_report.json`.

## Known boundaries

- Source labels and literal command structure limit what can be recovered. Arbitrary prose, unresolved filename fragments, or a missing source event cannot be reliably converted into filenames.
- Referenced filename matches do not prove execution, equal hashes, or a confirmed incident relationship.
- The tool analyzes only loaded records. A response total larger than the loaded count means other matching cases were not supplied.
- Original fields remain accessible. Derived fields are additional interpretations, not source replacements.
- Browser layout and interactive behavior should be verified on a supported local browser before claiming that testing has been done.
