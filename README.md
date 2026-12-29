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
npm run sync:i18n     # regenerate AR/EN tables from ../7aseb-rs/src/i18n/mod.rs
npm run test:e2e      # Playwright Electron smoke tests (needs a build first)
npm run typecheck     # tsc for main/preload/shared and renderer
npm run lint          # ESLint
npm run format:check  # Prettier check
npm run verify        # format:check + typecheck + lint + test
npm run dist          # build + electron-builder package
```

`make verify` runs the same complete gate via `npm run verify`.

## Packaging

```bash
npm run dist        # build + package for the current platform into release/
npm run dist:mac    # macOS DMG + ZIP
npm run dist:win    # Windows NSIS installer + ZIP
npm run dist:linux  # Linux AppImage + deb
```

`electron-builder.yml` uses `appId: com.a7md.haseb`, `productName: 7aseb` and bundles only
`out/` plus production dependencies. `assets/` and `LICENSE` are shipped through
`extraResources`; `sharp` and `@node-rs/argon2` native binaries are unpacked from the asar
(`asarUnpack`). Artifact names follow `7aseb-<version>-<platform>-<arch>.<ext>`.

## Releases (GitHub Actions)

- **CI** (`.github/workflows/ci.yml`): runs `npm ci` and `npm run verify` on pushes to
  `main`/`master` and on pull requests.
- **Release** (`.github/workflows/release.yml`):
  - Triggered by pushing a version tag that matches `package.json` (`0.1.0`,
    `0.2.0-beta.1`, …; no `v` prefix), or manually via `workflow_dispatch` with an existing
    `tag` input.
  - `prepare` validates the tag/version and creates or reuses a draft GitHub release with notes
    generated from commits since the previous version tag.
  - `verify` runs `npm run verify` on the tagged commit.
  - `build` runs Linux x64 (`ubuntu-latest`), macOS arm64 (`macos-latest`), macOS x64
    (`macos-26-intel`) and Windows x64 (`windows-latest`) in parallel, uploads the artifacts
    and per-platform `SHA256SUMS-<platform>.txt` to the draft release.
  - `verify-release` downloads the draft assets, verifies every expected file and hash with
    `scripts/release-assets.cjs`, writes the combined `SHA256SUMS.txt`, and uploads it.
  - `publish-release` publishes the verified draft; versions with a hyphen suffix are
    prereleases, stable versions become Latest. Already published releases are never
    overwritten.
  - Expected assets: `7aseb-<version>-linux-x86_64.AppImage`,
    `7aseb-<version>-linux-amd64.deb`, `7aseb-<version>-mac-{arm64,x64}.{dmg,zip}`,
    `7aseb-<version>-win-x64.{exe,zip}`, plus the checksum files.
  - Optional signing secrets: `MAC_CERTS`, `MAC_CERTS_PASSWORD` (plus `APPLE_ID`,
    `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` for notarization) and `WINDOWS_CERTS`,
    `WINDOWS_CERTS_PASSWORD`. Without them artifacts are unsigned.

To cut a release: bump `version` in `package.json`, commit, then:

```bash
git tag 0.1.0
git push origin main --tags
```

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
  ported from `7aseb-rs`, and the `haseb:invoke` command registry (`src/main/ipc/commands.ts`).
- **Preload** (`src/preload/`): exposes `window.haseb.invoke({ group, method, args })` via
  `contextBridge` with `contextIsolation: true`, `sandbox: true`.
- **Renderer** (`src/renderer/`): React 19 + React Router UI ported from the Dioxus views;
  `src/renderer/api.ts` provides the typed `invoke('group.method', args)` wrapper.
- **Shared** (`src/shared/`): domain types/pure functions, i18n tables, and the IPC contract
  (`src/shared/ipc.ts`, `HasebCommands`).

## License

See `LICENSE` (7aseb Source-Available Commercial Use License 1.0).
