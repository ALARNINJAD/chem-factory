# Chem Factory

A cozy chemistry sandbox game: mix ingredients in owned mixers to discover new
materials, track them in slot-based inventory, trade on a shared market, and
watch a robot keep the workshop running. This monorepo holds the Go REST API
(Gin + GORM + SQLite, JWT auth, economy v2) and the React 19 / Vite 8 / Three.js
3D hub frontend, plus the generated pixel-art and 3D assets and the tools that
build and verify them.

## Repository layout

```
chem-factory/
├── backend/            # Go API (module chem-factory): main.go (serve|migrate|seed),
│                       #   cmd/{server,migration,seed,assets}, .env(.example), sqlite.db
├── frontend/           # Vite 8 + React 19 + TypeScript + Tailwind v4 + pnpm
│                       #   dev proxy /api → http://127.0.0.1:8090
├── assets/             # generated game/ + landing/ pixel art and 3D models
│                       #   (uploaded to MinIO via backend cmd/assets)
├── tools/
│   ├── asset-gen/      # Python pixel-art generators + verifiers (stdlib only)
│   └── asset3d/        # Node 3D model generator + verifier
├── bruno/              # Bruno OpenCollection covering every HTTP endpoint
├── docs/
│   ├── backend.md      # backend reference: API overview, config, MinIO runbook, dev notes
│   ├── design/         # design docs 01–04 + frontend docs (HUB-VISUAL-RULES, cozy-gameplay-ux)
│   └── superpowers/    # plans and specs
├── .agents/            # agent skills
├── docker-compose.yml  # MinIO only (service "minio", 127.0.0.1:9000 API / :9001 console)
├── AGENTS.md           # repo rules for agents (API collection sync, graphify tooling)
├── Makefile            # shortcut targets (see `make help`)
└── README.md
```

## Prerequisites

- **Go 1.25.3+** (matches the `go` directive in `backend/go.mod`)
- **Node.js 20.19+ or 22.12+** and **pnpm** (frontend uses Vite 8 / React 19)
- **Docker** (optional) — only to serve assets locally from MinIO
- **Python 3** (optional) — only for the asset generators/verifiers in `tools/asset-gen/`
- **Node.js** — for `tools/asset3d/` scripts (same Node install as the frontend)

No external database is needed: the backend uses SQLite at `backend/sqlite.db`.

## Quick start (from the repo root)

### 1. Backend environment

```bash
cd backend
cp .env.example .env
openssl rand -hex 32   # paste the output as SECRET_KEY in backend/.env
```

Then edit `backend/.env`:

- `SECRET_KEY=<the 32+ char hex string>` — required; the placeholder in `.env.example` is rejected at startup, and `migrate` / `seed` validate it too.
- `CORS_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173` — comma-separated exact origins; empty denies all cross-origin browser requests.
- Defaults already set: `PORT=8090`, `DB_PATH=sqlite.db`, `HOST=127.0.0.1`, plus working `MINIO_*` development values (`minioadmin`), so the game server runs without MinIO or Docker.

### 2. Assets (optional — MinIO)

```bash
# from the repo root (run `cd ..` first if your shell is still in backend/ from step 1)
docker compose up -d

# upload the generated assets (idempotent; creates the bucket + public-read policy)
(cd backend && go run ./cmd/assets sync ../assets)
```

MinIO serves the S3 API at `http://localhost:9000` and a web console at
`http://localhost:9001` (both on loopback only). Stop it with `docker compose down`
(add `-v` to delete stored objects). Re-run sync with `--force` to re-upload
everything, or `go run ./cmd/assets policy` (both from `backend/`) to re-apply the bucket policy only.

Without MinIO the game still works: the frontend falls back to procedural
pixel art for missing assets. The API server never talks to MinIO.

### 3. Migrate, seed, serve the API

From the repo root (the step 2 block leaves your shell there):

```bash
cd backend
go run main.go migrate
go run main.go seed
go run main.go serve
```

- `migrate` creates/updates the SQLite schema and backfills legacy data (additive and idempotent).
- `seed` inserts the 9 default materials and 5 admin shop listings (idempotent).
- `serve` listens on `http://127.0.0.1:8090` and starts the Workshop NPC buyer worker.

### 4. Run the frontend

In a second terminal, from the repo root:

```bash
cd frontend
pnpm install
pnpm dev
```

The app is served at **http://127.0.0.1:5173** (also reachable as
`http://localhost:5173`) and the Vite dev proxy forwards `/api` to
`http://127.0.0.1:8090`. If the API is not running, the UI still loads but
registration/login and data requests fail with a 502 from the proxy.

Optional overrides live in `frontend/.env.local` (see `frontend/.env.example`):
`VITE_API_BASE_URL`, `VITE_ASSET_BASE_URL`, `VITE_ROBOT_POLL_MS`.

Frontend scripts (run from `frontend/`): `pnpm dev`, `pnpm build`, `pnpm preview`,
`pnpm lint`, `pnpm format`, `pnpm typecheck`, `pnpm test`, `pnpm e2e` — the same
commands the Make targets wrap.

### shadcn/ui

Configuration lives in `frontend/components.json` (`base-nova` style with Base UI,
CSS variables, `@/*` alias → `src/*`, Lucide icons); theme tokens are in
`frontend/src/index.css`. Add components from `frontend/` with
`pnpm dlx shadcn@latest add <component>`.

## Makefile shortcuts

Run `make help` at the repo root to list every target with a short description.

| Area | Targets |
| --- | --- |
| Setup | `install` (`pnpm install`) |
| Test | `test` (`test-backend` + `test-frontend`), `test-backend` (`go test ./...`), `test-frontend` (`pnpm test`) |
| Quality | `typecheck`, `lint`, `format` (frontend) |
| Build | `build` (`build-backend` + `build-frontend`), `build-backend` (`go build ./...`), `build-frontend` (`pnpm build`) |
| Assets | `assets-up`, `assets-down`, `assets-sync`, `assets-policy`, `assets-verify` |
| Database | `migrate`, `seed` |
| Dev | `dev-backend`, `dev-frontend` |

`dev-backend` and `dev-frontend` are long-running; run them in separate terminals.
Backend live reload with [air](https://github.com/air-verse/air) is also available
(`cd backend && air`, configured by `backend/.air.toml`).

## Asset tooling

Generated assets are committed under `assets/game/` and `assets/landing/`. They
are deterministic and stdlib-only to regenerate:

```bash
# from the repo root
python3 tools/asset-gen/verify_assets.py       # P0 pixel-art gate
python3 tools/asset-gen/verify_p1_missing.py   # P1 live-hub gate
node tools/asset3d/verify_assets.mjs           # v2 GLB models + PNG textures gate
```

See [tools/asset-gen/README.md](tools/asset-gen/README.md) for the generators,
options, and output mapping. Asset uploads use `go run ./cmd/assets sync ../assets`
(from `backend/`); see the [MinIO runbook](docs/backend.md#assets-minio) for
buckets, policy, CORS, and production credential rules.

## Documentation

- [docs/backend.md](docs/backend.md) — backend API overview, configuration table, MinIO runbook, project structure, development notes
- [bruno/](bruno/) — Bruno OpenCollection covering every endpoint (protected requests use `Authorization: Bearer {{access_token}}`)
- [docs/design/](docs/design/) — architecture and behavior design docs:
  [01-foundation.md](docs/design/01-foundation.md),
  [02-behavior-data.md](docs/design/02-behavior-data.md),
  [03-gameplay-backend.md](docs/design/03-gameplay-backend.md),
  [04-economy-v2.md](docs/design/04-economy-v2.md) (binding economy spec),
  [04-gameplay-frontend.md](docs/design/04-gameplay-frontend.md),
  [HUB-VISUAL-RULES.md](docs/design/HUB-VISUAL-RULES.md),
  [cozy-gameplay-ux.md](docs/design/cozy-gameplay-ux.md)
- [AGENTS.md](AGENTS.md) — repo rules for agents (keep `bruno/` in sync on API changes)
- `frontend/design-previews/` — Three.js design directions and the asset manifest

## Git

This directory is not a git repository yet; run `git init` at the repo root when
ready. The root `.gitignore` covers both apps (`.env*` except `.env.example`,
SQLite files, `node_modules`, `dist`, `tmp`, `graphify-out`, logs, editor files,
`.superpowers`). There is one root `.gitignore`; `backend/` and `frontend/` have
no per-app ignore files.
