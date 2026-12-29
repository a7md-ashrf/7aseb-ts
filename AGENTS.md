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
  SQLite 3.54.1, FTS5, `backup()`). `@node-rs/argon2` provides synchronous Argon2id that is
  byte-compatible with the Rust `argon2` crate, including the `secret` pepper (fixed Rust PHC
  vector verified in `tests/main/services/password.test.ts`).
- TypeScript is pinned to 6.0.x because `typescript-eslint` 8.x does not support TS 7 yet.

## Commands

```bash
npm run dev           # Electron dev (electron-vite)
npm run build         # typecheck + electron-vite build into out/
npm run typecheck     # tsc (node + web configs)
npm run lint          # ESLint flat config
npm run format:check  # Prettier check
npm run sync:i18n     # regenerate src/shared/i18n/messages.generated.ts from 7aseb-rs
npm test              # Vitest unit + integration tests
npm run test:e2e      # Playwright Electron UI smoke test (run npm run build first)
npm run dist          # build + electron-builder package into release/
npm run dist:mac     # macOS dmg + zip
npm run dist:win     # Windows nsis + zip
npm run dist:linux   # Linux AppImage + deb
make verify           # full gate (fmt-check + typecheck + lint + test)
make package          # alias for npm run dist
```

## Architecture

- `src/shared/` — domain types and pure functions (money, errors, settings, sale quote,
  i18n), IPC contract (`ipc.ts`), `APP_VERSION`, plus `clock.ts` and `print.ts` (pure helpers
  needed by both main and renderer; `src/main/platform/{clock,print}.ts` re-export them to keep
  the Rust module layout). Safe to import from main and renderer.
- `src/main/` — Electron main process. `index.ts` bootstrap order: dotenv → paths → data dirs →
  `app.setPath('userData', <dataDir>/electron)` → single-instance locks → logging → services →
  IPC → window. `platform/` ports `7aseb-rs/src/platform/`; `data/` ports repositories (SQL
  verbatim, `db.ts` wraps `node:sqlite`); `services/` ports use cases. `services/index.ts`
  (`initServices`) is the full Rust `Services::init` startup sequence.
- `src/main/ipc/commands.ts` — `CommandRegistry` + `buildRegistry(controls)` wiring every
  command listed in `src/shared/ipc.ts` (`HasebCommands`), and `createDispatch` (pure, testable
  without Electron; Electron dialogs/quit go through `AppControls`). `src/main/ipc/register.ts`
  provides the real Electron `AppControls` and wires `ipcMain.handle('haseb:invoke', ...)`.
- `src/shared/ipc.ts` — the typed command contract (`HasebCommands`), `CommandArgs` /
  `CommandResult`, and `COMMAND_NAMES` (compile-time checked complete; tested against the
  registry).
- `src/preload/index.ts` — `contextBridge.exposeInMainWorld('haseb', { invoke })`; sandboxed.
- `src/renderer/api.ts` — `invoke('group.method', args)` typed wrapper that throws `AppError`
  for `{ ok: false }` responses.
- `src/renderer/app/state.tsx` — React port of `AppState` (context + setters mirroring Dioxus
  signals; `lockScreen`, `clearSession`, `ok/fail/failError`, `reloadSettings`, `setLanguage`,
  `signOut`, toast TTL).
- `src/renderer/app/hooks.ts` — `useAsyncResource` (React equivalent of Dioxus `use_resource`:
  loading/data/error/refresh).
- `src/renderer/views/` — mirrors `7aseb-rs/src/views/` (all 22 modules; `shell.tsx` has
  `AuthSplit`, `RestartGate`, `AuthLayout`, `AppLayout`, `LockOverlay`, `authRouteTarget`,
  `routeRequiresAdmin`). `components/` mirrors `7aseb-rs/src/components/` (`ui.tsx`,
  `Icon.tsx`, `Sidebar.tsx`, `Receipt.tsx`); `print.ts` runs the receipt print logic without
  `eval` (CSP-safe).
- `src/renderer/App.tsx` — loads `system.startup`, wraps `<RestartGate>` around the
  `HashRouter` route table (`routes.rs` parity), renders `<ToastHost />`.
- `assets/` — verbatim copies of `../7aseb-rs/assets/` (styling, icons, logos, tailwind).
- `tests/main/` — Vitest tests for main-process code (`services/integration.test.ts` mirrors
  `7aseb-rs/src/services/integration_tests.rs`); `tests/renderer/views.test.tsx` ports the
  Rust view unit tests and the 3 UI integration tests with React Testing Library;
  `tests/e2e/smoke.spec.ts` drives the real Electron UI (setup → recovery code → login →
  treasury setup → dashboard → create product → sell for cash → receipt → lock/unlock) and
  asserts DB rows, lock release, daily backup and logs.

## Current port status

- Done: Phase 0 scaffold/toolchain; Phase 1 shared domain, generated i18n, platform, database
  core/migrations; Phase 2 data repositories, services, full startup, integration tests;
  Phase 3 typed IPC contract/registry for all commands, Electron dialog controls, preload
  bridge; Phase 4 renderer state/router/components/all 22 views and renderer tests; Phase 5
  packaging (electron-builder config verified, packaged app smoke tested).
- Shared DTOs used by the renderer live in `src/shared/domain/*`; main modules re-export them
  so existing imports keep working.

## Packaging

- `electron-builder.yml`: `appId: com.a7md.haseb`, `productName: 7aseb`, output `release/`.
  Targets: mac `dmg` + `zip`, win `nsis` + `zip`, linux `AppImage` + `deb`. Artifact names:
  `7aseb-${version}-{mac-${arch}.{dmg,zip},win-${arch}.{exe,zip},linux-${arch}.{AppImage,deb}}`
  (electron-builder expands `${arch}` to `x86_64`/`amd64` for Linux AppImage/deb).
- `files` excludes source/tests/scripts/assets/build/docs; only `out/**` and production
  `node_modules` go into `app.asar`.
- `assets/` (verbatim copy of the Rust assets) and `LICENSE` are shipped via
  `extraResources` → `process.resourcesPath/assets` in packaged builds.
- `asarUnpack` unpacks native binaries for `sharp` (`@img/*`) and `@node-rs/argon2`.
- Signing is driven by CI env/secrets (`CSC_IDENTITY_AUTO_DISCOVERY=false` when unsigned;
  optional `MAC_CERTS`/`WINDOWS_CERTS`). Verified locally that the unsigned packaged app
  launches, loads assets, sharp and argon2, migrates a fresh DB, and serves the IPC bridge.

## Release automation

- `.github/workflows/ci.yml` — push to `main`/`master` and PRs: `npm ci` + `npm run verify`
  (Node 24, ubuntu-latest).
- `.github/workflows/release.yml` — inspired by `../7asebCafe/.github/workflows/release.yml`.
  Triggers on pushed version tags (`[0-9]*`, must equal `package.json` version; no `v` prefix)
  or `workflow_dispatch` with an existing `tag`. Jobs: `prepare` (validates tag/version, creates
  or reuses draft release with generated notes from commits since the previous version tag) →
  `verify` (`npm run verify`) → `build` matrix (linux-x64 `ubuntu-latest`, mac-arm64
  `macos-latest`, mac-x64 `macos-26-intel`, win-x64 `windows-latest`; each runs `npm ci`,
  `npm run build`, `electron-builder --publish never`, creates per-platform checksums, uploads to
  the draft) → `verify-release` (downloads draft assets, runs
  `scripts/release-assets.cjs verify`) → `publish-release` (marks draft published; hyphen
  versions are prereleases, stable versions Latest; refuses to overwrite published releases).
- `scripts/release-assets.cjs` (copied from 7asebCafe, adapted for our artifact names): `create
  --dir <dir> --platform <platform> --version <version>` prints expected artifact paths and
  writes `SHA256SUMS-<platform>.txt`; `verify --dir <dir> --version <version>` validates every
  platform's checksum file + artifacts and writes `SHA256SUMS.txt`.
- Release assets are `7aseb-<version>-linux-x86_64.AppImage`,
  `7aseb-<version>-linux-amd64.deb`, `7aseb-<version>-mac-{arm64,x64}.{dmg,zip}`,
  `7aseb-<version>-win-x64.{exe,zip}` and `SHA256SUMS*.txt`.
- To release: bump `package.json` version, commit, `git tag 0.1.0 && git push origin main --tags`.
- **GitHub Actions quirks:** `npm ci` on Linux requires optional `@electron/windows-sign`
  entries to be present in `package-lock.json` (repair by regenerating the lockfile with a full
  `npm install --ignore-scripts` from a clean resolution, not just `--package-lock-only`).
  `tests/main/i18n.test.ts` skips the sibling-Rust-source comparison when `../7aseb-rs` is not
  checked out (CI).
- Verified: release `0.1.0` was built and published by `.github/workflows/release.yml`
  (prepare → verify → linux-x64/mac-arm64/mac-x64/win-x64 builds → verify-release →
  publish-release), with all 8 artifacts + `SHA256SUMS*.txt` attached. `ci.yml` Verify job passed.

## Gotchas

- `electron-builder.yml` uses `extraResources` to ship `assets/`; in dev `resolveAssetPath`
  reads from `app.getAppPath()/assets`, in production from `process.resourcesPath/assets`.
- `node:sqlite` `stmt.get/all/run` rejects booleans and `undefined`; convert to `0/1` and
  `null`. It binds JS numbers as SQLite REAL, so `Db.bindValue` binds safe integers as BigInt
  (rusqlite binds i64 as INTEGER; without this `app_meta.last_seen_at` became `"1000.0"`). It
  throws `RangeError` when reading integers beyond `Number.MAX_SAFE_INTEGER` unless
  `setReadBigInts(true)` is used; `Db` always sets it and converts safe bigints back to numbers.
- `Db.open()` is async (the pre-migration backup uses `node:sqlite`'s async `backup()`);
  `Db.openInMemory()` is the synchronous test helper. `restoreFrom()` is file-backed only.
- Trigger/constraint error messages from `node:sqlite` match rusqlite's strings
  (`UNIQUE constraint failed: users.username`, `last admin`, `integer overflow`, ...); see
  `appErrorFromSqliteMessage` in `src/shared/domain/errors.ts`.
- `i18n` tables are generated: run `npm run sync:i18n` after any change to
  `../7aseb-rs/src/i18n/mod.rs`; `npm run check:i18n` / the i18n test fails if stale.
- Migrations are imported with Vite `?raw`, so they are embedded in the main bundle and also
  kept byte-identical under `src/main/data/migrations/`.
- Each Rust `#[test]` was ported with the same scenario name (camelCase in Vitest). Test data
  uses temp dirs / in-memory DBs only.
- When probing compatibility with the live Rust database, copy it with the SQLite backup API
  into a temp dir **and set the copy's `settings.backup_dir` to a temp dir** — otherwise startup
  `autoDaily` writes a daily backup into the real `~/Library/Application Support/7aseb/backups`.
- `eslint-plugin-react-hooks` v7 enforces React Compiler rules (`set-state-in-effect`,
  `refs`). The async-resource hook and a few views intentionally sync fetched data into state in
  effects; those exact lines carry justified `eslint-disable-next-line` comments.
- `jsdom@31.3.0` declares Node `>=24.15` while this machine runs Node 24.7 (npm warns, tests
  work). Electron's bundled Node is 24.24.
- Renderer views never import `src/main/**`; they call `invoke('group.method', args)` and use
  pure `src/shared/**` helpers only.
- `prettier` ignores `assets/`, migrations, the generated i18n file and markdown so verbatim
  copies stay byte-identical.
