# 7aseb (حاسب) — TypeScript + Electron

Arabic-first, offline desktop point-of-sale application. This is the TypeScript + Electron
port of `../7aseb-rs`; it is designed to be database- and behavior-compatible with the Rust
version (same data directory, same SQLite schema/migrations, same service rules and UI text).

## Prerequisites

- Node.js 24 (this machine: `export PATH="$HOME/.nvm/versions/node/v24.7.0/bin:$PATH"`)
- npm 11
- Electron 45 (installed as a dev dependency; ships Node 24 and built-in `node:sqlite`)

## Commands

```bash
npm install            # install dependencies
npm run dev           # run the Electron app with hot reload
npm run build         # type-check + build main/preload/renderer into out/
npm test              # Vitest unit + integration tests
npm run test:e2e      # Playwright Electron smoke tests (needs a build first)
npm run typecheck     # tsc for main/preload/shared and renderer
npm run lint          # ESLint
npm run format:check  # Prettier check
npm run dist          # build + electron-builder package
```

`make verify` runs the complete gate (format check, typecheck, lint, tests).

## Environment overrides

Same as the Rust app (see `.env.example`):

- `HASEB_DATA_DIR` — application data directory
- `HASEB_DB_PATH` — exact SQLite path (takes precedence over `HASEB_DATA_DIR`)
- `HASEB_LOG_DIR` — log directory
- `HASEB_DEV_SEED=true` — seed demo data in development runs only
- `HASEB_PASSWORD_PEPPER` — optional base64 Argon2 pepper (≥16 bytes decoded)
- `HASEB_LOAD_DOTENV=1` — load `.env` in packaged builds

Default data directory on macOS: `~/Library/Application Support/7aseb` (DB:
`haseb.sqlite3`, backups: `backups/`, logs: `logs/`, lock: `.haseb.lock`).

## Architecture

- **Main process** (`src/main/`): owns SQLite (`node:sqlite`), all domain/data/service logic
  ported from `7aseb-rs`, and the `haseb:invoke` IPC registry.
- **Preload** (`src/preload/`): exposes `window.haseb.invoke({ group, method, args })` via
  `contextBridge` with `contextIsolation: true`, `sandbox: true`.
- **Renderer** (`src/renderer/`): React 19 + React Router UI ported from the Dioxus views.
- **Shared** (`src/shared/`): domain types/pure functions, i18n tables, IPC contract.

## License

See `LICENSE` (7aseb Source-Available Commercial Use License 1.0).
