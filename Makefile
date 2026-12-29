.DEFAULT_GOAL := help

.PHONY: help install test test-backend test-frontend typecheck lint format \
	build build-backend build-frontend \
	up up-minimal down restart logs clean ps status \
	mysql-shell mysql-logs minio-logs adminer-logs \
	assets-sync assets-policy assets-verify \
	migrate seed dev-backend dev-frontend

COMPOSE := docker compose -f docker-compose.yml
HARD_DEPS := mysql minio

help: ## Show this help
	@awk 'BEGIN { FS = ":.*## "; printf "Usage: make <target>\n\nTargets:\n" } /^[a-zA-Z_-]+:.*?## / { printf "  %-16s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

## Setup

install: ## Install frontend dependencies (pnpm install)
	cd frontend && pnpm install

## Test, typecheck, lint, format

test: test-backend test-frontend ## Run backend and frontend tests

test-backend: ## Run Go tests (go test ./...; temporary tests only, no committed *_test.go)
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

## Dev environment (Docker: MySQL, Adminer, MinIO)

up: ## Start all dev services (MySQL, Adminer, MinIO)
	$(COMPOSE) up -d

up-minimal: ## Start only hard dependencies (MySQL, MinIO)
	$(COMPOSE) up -d $(HARD_DEPS)

down: ## Stop all dev services
	$(COMPOSE) down

restart: ## Restart all dev services
	$(COMPOSE) restart

logs: ## Follow logs for all dev services
	$(COMPOSE) logs -f

clean: ## Stop dev services and remove their volumes
	$(COMPOSE) down -v

ps: ## List dev service containers
	$(COMPOSE) ps

status: ## Show dev service URLs
	@echo "=== Service Status ==="
	@echo "MySQL: http://127.0.0.1:3306"
	@echo "Adminer: http://127.0.0.1:8080"
	@echo "MinIO: http://127.0.0.1:9000"
	@echo "MinIO Console: http://127.0.0.1:9001"

mysql-shell: ## Open MySQL shell as chem_factory
	$(COMPOSE) exec mysql mysql -u chem_factory -pchem_factory chem_factory

mysql-logs: ## Follow MySQL logs
	$(COMPOSE) logs -f mysql

minio-logs: ## Follow MinIO logs
	$(COMPOSE) logs -f minio

adminer-logs: ## Follow Adminer logs
	$(COMPOSE) logs -f adminer

## Assets (MinIO; needs the dev Docker stack or another MinIO)

assets-sync: ## Upload game/ and landing/ assets to MinIO
	cd backend && go run ./cmd/assets sync ../assets

assets-policy: ## Re-apply the MinIO public-read bucket policy
	cd backend && go run ./cmd/assets policy

assets-verify: ## Verify generated pixel-art assets (Python, stdlib only)
	python3 tools/asset-gen/verify_assets.py && python3 tools/asset-gen/verify_p1_missing.py

## Database

migrate: ## Apply pending SQL migrations + data backfill (idempotent; needs MySQL up)
	cd backend && go run main.go migrate

seed: ## Seed default materials and admin shop listings (idempotent; needs MySQL up)
	cd backend && go run main.go seed

## Dev servers

dev-backend: ## Run the API server at http://127.0.0.1:8090
	cd backend && go run main.go serve

dev-frontend: ## Run the Vite dev server at http://127.0.0.1:5173
	cd frontend && pnpm dev
