# Case Pivot

Case Pivot groups XSOAR cases from a search response or export. It runs offline as a single HTML file.

## Use Case Pivot

1. Download [dist/index.html](dist/index.html) and open the saved file in your browser.
2. Copy the XSOAR search response body, paste it into **Paste response**, and click **Load**. Use **Open file** for a saved response or a CSV/TSV export.
3. When command evidence is available, choose **Commands** to compare cases across hosts and accounts using identical command text or a shared launcher, leading options, and last literal filename. Open a case and expand **Command evidence** to see the original command and source.

Use **Files** for shared filenames, **More pivots** for fields such as host, user, or hash, and **Shared fields** to see repeated values across the selected cases.

Each successful **Load** replaces the current snapshot. The loaded count is the number of distinct case IDs available to group. XSOAR’s reported total can be higher. **Clear** removes both the current snapshot and any loaded history.

Imports support JSON, CSV, TSV, base64, and gzip. Gzip requires native decompression support in your browser.

## Check earlier cases

Load the active cases, then use **Open history** to open a closed-case export. Open any active case to see earlier matches, ranked by the evidence they share. Expand a match reason to see the source in each case. If you load one combined export, the same view checks earlier cases in that snapshot.

The **Time** setting determines whether the comparison uses Occurred or Created. Case Pivot reports dates it could not verify and shows the scope of the comparison.

## Optional XSOAR capture

1. In Case Pivot, open **Help** and drag **Capture XSOAR cases** to your bookmarks bar.
2. In XSOAR, click the bookmark just before running your queue search. Check the captured count, then click **Copy latest cases**.
3. Paste the copied response into Case Pivot and click **Load**. To switch capture endpoints, click **Stop** in XSOAR and start the bookmark again.

The bookmarklet copies the latest response. When it shows fewer captured rows than XSOAR reports, use an export to include more cases.

## Build and test

Building and testing requires Python 3 and Node.js. Run these commands from the repository root in a fresh checkout.

```sh
python3 scripts/build_pivot.py
node test/test_pivot_engine.cjs
node test/test_nested_json.cjs
node test/test_pivot_evidence.cjs
node test/test_pivot_history.cjs
node test/test_pivot_capture.cjs
node test/test_pivot_field_stats.cjs
```

The full replay suite uses private captures and expectations in the Git-ignored `.local_samples/` directory. See [the handoff](.agents/HANDOFF.md) for the full test commands and [AGENTS.md](AGENTS.md) for project conventions.
