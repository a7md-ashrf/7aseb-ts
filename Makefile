.PHONY: help install dev desktop build start typecheck lint fmt fmt-check test test-e2e verify package dist dist-mac dist-win dist-linux reset-db reset-backups reset-all clean

.DEFAULT_GOAL := help

# node/npm are not always on PATH (nvm); fall back to the installed Node 24 toolchain.
# GNU Make 3.81's fast path ignores exported PATH updates, so prefix each command.
ifeq ($(shell command -v node 2>/dev/null),)
NPM := PATH="$(HOME)/.nvm/versions/node/v24.7.0/bin:$$PATH" npm
NODE := PATH="$(HOME)/.nvm/versions/node/v24.7.0/bin:$$PATH" node
else
NPM := npm
NODE := node
endif

help: ## Show available commands
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  make %-14s %s\n", $$1, $$2}'

install: ## Install dependencies
	$(NPM) ci

dev: ## Run the Electron app in development mode with hot reload
	$(NPM) run dev

desktop: dev ## Alias for dev

build: ## Type-check and build main/preload/renderer
	$(NPM) run build

start: ## Preview the built app
	$(NPM) run start

typecheck: ## Type-check main/preload/shared and renderer
	$(NPM) run typecheck

lint: ## Lint with ESLint
	$(NPM) run lint

fmt: ## Format source files with Prettier
	$(NPM) run format

fmt-check: ## Check formatting without changing files
	$(NPM) run format:check

test: ## Run unit and integration tests
	$(NPM) run test

test-e2e: ## Run Electron end-to-end tests (Playwright)
	$(NPM) run test:e2e

verify: ## Complete quality gate (npm run verify)
	$(NPM) run verify

package: ## Build distributables for the current platform
	$(NPM) run dist

dist: package

dist-mac: ## Build macOS distributables
	$(NPM) run dist:mac

dist-win: ## Build Windows distributables
	$(NPM) run dist:win

dist-linux: ## Build Linux distributables
	$(NPM) run dist:linux

reset-db: ## Delete the local database and sidecars (does not load .env)
	$(NODE) scripts/reset-db.mjs

reset-backups: ## Remove backup files, safety copies, pre-migration backups and restore markers
	$(NODE) scripts/reset-backups.mjs

reset-all: reset-backups reset-db ## Reset backups and the database together

clean: ## Remove build artifacts
	rm -rf out release test-results playwright-report
