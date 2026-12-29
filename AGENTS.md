# AGENTS.md — 7aseb-ts

TypeScript + Electron port of `../7aseb-rs` (authoritative Rust/Dioxus implementation).
The port must stay database- and behavior-compatible with the Rust app.

## Hard rules

- **The user manages git.** Never run state-changing git commands or edit `.git`.
- **`../7aseb-rs/` is the source of truth** for behavior, SQL, error keys, i18n text, UI
  structure and tests. Read the Rust source and `../7aseb-rs/AGENTS.md` before porting logic.
- **Migrations are copied verbatim** from `../7aseb-rs/src/data/migrations/` and applied by
  exact name. Never edit an applied migration; append a new one in both places if needed.
- **Same database as the Rust app**: same default data dir (`~/Library/Application Support/7aseb`),
  `HASEB_DATA_DIR` / `HASEB_DB_PATH` overrides, `haseb.sqlite3`, `app_meta` keys, `error.*` keys,
  and AR/EN strings.
- **Money**: `_minor` columns are piastres; all user input/display is whole EGP. Never introduce
  sub-pound tender. For i64 overflow parity use BigInt math.
- **UI assets are verbatim copies** in `assets/` (CSS, 37 Lucide SVG icons, logos, tailwind.css).
  Never use emoji, text glyphs, or inline `<svg>` in UI code.
- Do not touch the live app database while testing; use a temp `HASEB_DATA_DIR`.

## Environment

- `node`/`npm` are not on the default PATH:
  `export PATH="$HOME/.nvm/versions/node/v24.7.0/bin:$PATH"` (Node 24.7.0, npm 11.5.1).
- Electron 45.8.2 ships Node 24.24.0 with built-in `node:sqlite` (verified: `DatabaseSync`,
  FTS5, `backup()`). `argon2` npm package is hash-compatible with the Rust `argon2` crate,
  including the `secret` pepper.
- TypeScript is pinned to 6.0.x because `typescript-eslint` 8.x does not support TS 7 yet.

## Commands

```bash
npm run dev           # Electron dev (electron-vite)
npm run build         # typecheck + electron-vite build into out/
npm run typecheck     # tsc (node + web configs)
npm run lint          # ESLint flat config
npm run format:check  # Prettier check
npm test              # Vitest unit + integration tests
npm run test:e2e      # Playwright Electron smoke test (run npm run build first)
npm run dist          # electron-builder package into release/
make verify           # full gate
```

## Architecture

- `src/shared/` — domain types and pure functions (money, errors, settings, sale quote,
  i18n), IPC contract (`ipc.ts`), `APP_VERSION`. Safe to import from main and renderer.
- `src/main/` — Electron main process. `index.ts` bootstrap order: dotenv → paths → data dirs →
  `app.setPath('userData', <dataDir>/electron)` → single-instance locks → services → IPC → window.
  `platform/` ports `7aseb-rs/src/platform/`; `data/` ports repositories (SQL verbatim);
  `services/` ports use cases. `ipc/commands.ts` is the pure command registry (testable without
  Electron); `ipc/register.ts` wires `ipcMain.handle('haseb:invoke', ...)`.
- `src/preload/index.ts` — `contextBridge.exposeInMainWorld('haseb', { invoke })`; sandboxed.
- `src/renderer/` — React 19 UI; `views/` mirrors `7aseb-rs/src/views/`; `components/` mirrors
  `7aseb-rs/src/components/`; `app/` holds AppState router guards.
- `assets/` — verbatim copies of `../7aseb-rs/assets/` (styling, icons, logos, tailwind).
- `tests/main/` — Vitest tests for main-process code; `tests/renderer/` for RTL tests;
  `tests/e2e/` for Playwright Electron tests.

## Gotchas

- `electron-builder.yml` uses `extraResources` to ship `assets/`; in dev `resolveAssetPath`
  reads from `app.getAppPath()/assets`, in production from `process.resourcesPath/assets`.
- `node:sqlite` `stmt.get/all/run` rejects booleans and `undefined`; convert to `0/1` and
  `null`. It throws `RangeError` when reading integers beyond `Number.MAX_SAFE_INTEGER` unless
  `setReadBigInts(true)` is used.
- Trigger/constraint error messages from `node:sqlite` match rusqlite's strings
  (`UNIQUE constraint failed: users.username`, `last admin`, `integer overflow`, ...); see
  `appErrorFromSqliteMessage` in `src/shared/domain/errors.ts`.
- `prettier` ignores `assets/`, migrations and markdown so verbatim copies stay byte-identical.
