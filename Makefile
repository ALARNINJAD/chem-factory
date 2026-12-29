.DEFAULT_GOAL := help

.PHONY: help install test test-backend test-frontend typecheck lint format \
	build build-backend build-frontend \
	assets-up assets-down assets-sync assets-policy assets-verify \
	migrate seed dev-backend dev-frontend

help: ## Show this help
	@awk 'BEGIN { FS = ":.*## "; printf "Usage: make <target>\n\nTargets:\n" } /^[a-zA-Z_-]+:.*?## / { printf "  %-16s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

## Setup

install: ## Install frontend dependencies (pnpm install)
	cd frontend && pnpm install

## Test, typecheck, lint, format

test: test-backend test-frontend ## Run backend and frontend tests

test-backend: ## Run Go tests (go test ./...)
	cd backend && go test ./...

test-frontend: ## Run frontend unit tests (vitest run)
	cd frontend && pnpm test

typecheck: ## Type-check the frontend (tsc -b --noEmit)
	cd frontend && pnpm typecheck

lint: ## Lint the frontend (eslint)
	cd frontend && pnpm lint

format: ## Format the frontend (prettier --write)
	cd frontend && pnpm format

## Build

build: build-backend build-frontend ## Build backend and frontend

build-backend: ## Compile all Go packages (go build ./...)
	cd backend && go build ./...

build-frontend: ## Build the production frontend bundle (tsc -b && vite build)
	cd frontend && pnpm build

## Assets (MinIO)

assets-up: ## Start MinIO in Docker (docker compose up -d)
	docker compose up -d

assets-down: ## Stop MinIO (docker compose down)
	docker compose down

assets-sync: ## Upload game/ and landing/ assets to MinIO
	cd backend && go run ./cmd/assets sync ../assets

assets-policy: ## Re-apply the MinIO public-read bucket policy
	cd backend && go run ./cmd/assets policy

assets-verify: ## Verify generated pixel-art assets (Python, stdlib only)
	python3 tools/asset-gen/verify_assets.py && python3 tools/asset-gen/verify_p1_missing.py

## Database

migrate: ## Create/update the SQLite schema (additive, idempotent)
	cd backend && go run main.go migrate

seed: ## Seed default materials and admin shop listings (idempotent)
	cd backend && go run main.go seed

## Dev servers

dev-backend: ## Run the API server at http://127.0.0.1:8090
	cd backend && go run main.go serve

dev-frontend: ## Run the Vite dev server at http://127.0.0.1:5173
	cd frontend && pnpm dev
