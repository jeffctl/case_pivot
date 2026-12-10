# case_pivot

Open this folder as a Codex project. Read `AGENTS.md` and `.agents/HANDOFF.md` before changing code.
The usable app is `dist/index.html`. It runs as a standalone local HTML file. End users need no build tools, API key, server, package installation, or CLI.
This repository includes the source modules (`js/`, `css/`, `templates/`), build script (`scripts/`), and tests (`test/`). The full regression suite uses private captures and expected values stored locally in the Git-ignored `.local_samples/` directory.

## Development

Build from the project root with:

```bash
python3 scripts/build_pivot.py
```
Run the tests in `test/` listed in `.agents/HANDOFF.md`. Development tests use Node.js and Python 3. These are development requirements only.

## First message in Codex

> Read AGENTS.md and .agents/HANDOFF.md. Continue this existing Case Pivot project. First confirm the current state and wait for my next change request. Preserve the working import and interface behavior.
