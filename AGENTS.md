# Project instructions

Agent workspace (.agents/)

- Read `.agents/HANDOFF.md` at the start of every session for active task context.
- Update `.agents/HANDOFF.md` before ending a session with completed changes and next steps.

Directory map

- `css/`, `js/`, `templates/`: Source modules and HTML template. Edit these files.
- `VERSION`: Release version printed by the build.
- `scripts/build_pivot.py`: Builds the offline app.
- `test/`: Node `.cjs` tests and `test/pivot_dom_harness.cjs`.
- `dist/`: Generated `index.html` and `MANIFEST.sha256.json`. Never edit directly.
- `.local_samples/`: Private test captures (git-ignored). Never publish or commit these files.

## User and communication

- The user is Jeff, a SOC lead engineer. Prioritize correctness, progress, precision, and brevity.
- Never use em dashes or emojis.
- Give short, direct status updates and final responses.
- Validate claims against the actual files and inputs. Distinguish executed checks from assumptions.
- Do not ask the user to repeat requirements or data already in this project.
- Resolve routine reversible implementation choices without asking permission.

## Product requirements

- Deliver one offline HTML tool with no external scripts, styles, fonts, telemetry, or network requests.
- End users have no XSOAR API access or CLI workflow. Do not add either requirement.
- Preserve normal textarea paste followed by Load. Do not read the clipboard, intercept paste globally, add a demo, or add an append-page workflow.
- Every load replaces the snapshot. Collapse duplicate case IDs using the last record. Clear must remove input, raw and derived data, provenance, cached statistics, visible and hidden DOM, and pending asynchronous work.
- Keep the main display minimal and clean. Put optional instructions in Help or Settings.
- All dropdowns must remain searchable by multiple typed characters.
- Keep IDs, owners, and timestamps intact on one line. Allow ordinary text to wrap at natural boundaries.
- Created is the time XSOAR generated the case. Occurred is the underlying event time.
- The risk-threshold title is a legitimate case trigger. Contributing risk rules are separate evidence. Direct detections can have other titles.
- Preserve host/user domains, trailing dollar signs, source case, original values, and source provenance. Case-insensitive matching remains opt-in.
- Group counts use distinct case IDs. Show the unique union and Other complement; do not imply that overlapping group counts sum to all cases.
- Decode complete valid embedded JSON without repairing malformed quotes or backslashes. Never execute or evaluate captured commands.
- Recovered command filenames are references, not proof of execution or identical binaries. Do not reconstruct paths by resolving script variables.

## Implementation and verification

- Edit the source modules and template, then run the build script to update dist/. Keep generated output synchronized.
- Bump `VERSION` when releasing changes. Keep `dist/index.html` as the standalone app filename.
- Use meaningful regression checks for changed behavior. Do not weaken tests to conceal a defect.
- `test/pivot_dom_harness.cjs` verifies JavaScript behavior in a Node VM and DOM shim. Browser layout and permissions require a live browser check.
- Prefer rg for searches. Keep final instructions short.
