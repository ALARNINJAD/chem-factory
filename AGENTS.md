## Repository layout

`chem-factory` monorepo: `backend/` (Go API), `frontend/` (React/Vite app), `assets/` (generated art, uploaded to MinIO), `tools/` (asset generators/verifiers), `docs/` (design docs and plans), root `README.md` (single project README), root `Makefile` (shortcuts; see `make help`).

## Bruno API collection

HTTP API requests live in `bruno/` as a Bruno OpenCollection (`opencollection.yml`, per-folder `folder.yml`, request `*.yml`).

**MANDATORY after any API change** (new/changed/removed route, method, path, auth, request/response body, or query params in handlers, routers, DTOs, or middleware that affect the public HTTP surface):
1. Update the matching request under `bruno/` in the same change.
2. Add a new folder/request YAML for new endpoints; delete or rename for removed ones.
3. Keep `{{base_url}}` and `{{access_token}}` (or other collection vars) — do not hardcode host/token.
4. Do not leave the collection stale; a PR that changes the API without updating `bruno/` is incomplete.

Do not invent endpoints that are not in the code. Prefer the existing folder layout (`auth`, `user`, `inventory`, `market`, `mixer`).

## Docs (mandatory)

After each change, update related docs and the README so they stay accurate with the code.

## Tests

Do not keep `*_test.go` files in the repository. Only add `*_test.go` files temporarily while working, and delete them when your job is finished.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, use the graph before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with rg, so do not grep again to confirm. Use `graphify query "<question>"` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.

## Git

Do not commit or push on your own. Only run `git commit` or `git push` when the user explicitly asks you to in that turn.