# Repository Guidelines

## Project Structure & Module Organization
- Server bootstraps through `src/index.ts`; middleware in `src/middleware/`, routes in `src/routes/`, and logic (downloads, mounts, sync) in `src/services/`.
- React admin console lives under `src/client/` with feature pages in `pages/`, shared UI in `components/`, and Zustand stores in `stores/`. SQLite data files sit in `data/`, consolidated logs in `logs/`, and the compiled bundle in `dist/`.

## Build, Test & Deploy
- `npm run dev` starts the API watcher; `npm run dev:frontend` serves Vite for UI work.
- Run `npx tsc` after `npm run build` and before `pm2 restart 0`. Vite overwrites `dist/`, and skipping TypeScript recompilation leaves `dist/index.js` missing, which has produced 502 responses on https://emby.openweb.live (latest: 2025-09-24).
- `npm run typecheck`, `npm run lint`, and the targeted `test_*.js` Puppeteer scripts gate major auth, download, and mount changes.

## Coding Style & Conventions
- Two-space indentation; `camelCase` for variables/functions, `PascalCase` for React components and service classes.
- Keep Express handlers thin—delegate side effects to the relevant service modules. Share DTOs or view models from a central location to keep the UI and API aligned.

## Operational Notes
- JWT tokens expire after 24 h. A 401 on `/api/movies/latest` or the console log `Latest movies failed: 401` (observed 2025-09-24) means the session is stale; the UI now clears storage and forces `/login`, so re-authenticate before re-testing.
- The download health monitor emits `[DownloadHealth]` snapshots each minute. Use `tail -f logs/combined.log` to confirm the queue resets stuck jobs before intervening.
- Azure storage tooling logs the full rclone command, stdout, and stderr, supports custom CDN endpoints, and surfaces backend error text directly in the UI. File Explorer deletes now scrub matching rclone remotes and `/mnt/file-explorer-*` directories.
- The Content page’s **Sync Latest** button calls `/api/movies/sync-latest`, refreshes the cached catalogue, and badges items already present on Emby 2 (checkboxes disabled).

## PostgreSQL Migration Playbook
- The canonical migration plan lives in `postgresql.xlsx` at the repository root and is also mirrored under `docs/postgres-migration/postgresql-migration-plan.xlsx`. Deployments should publish the root copy to https://emby.openweb.live/postgresql.xlsx so the team can retrieve it even if conversations are lost.
- The workbook breaks the SQLite → external PostgreSQL transition into four phases (Baseline Audit & Instrumentation, Adapter & Schema Sync, Cutover & Live Validation, Post-Cutover Hardening). Each row includes step IDs, command references, verbose error logging requirements, validation gates, rollback procedures, and ownership.
- Before touching database code or data, review the appropriate phase in the spreadsheet, execute every validation/rollback prerequisite, and log evidence artifacts (logs, screenshots, diff reports) in `docs/postgres-migration/`.
- Verbose error instrumentation (log tags `[PG-*]`, `[DB-BACKUP-*]`, `[DB-SHADOW-*]`, etc.) is mandatory during all migration work so issues surface immediately in `logs/combined.log` and external alerting.
- The detailed Phase 2 closeout → Phase 3 cutover checklist now lives in `stepstophase3.xlsx` (published at https://emby.openweb.live/stepstophase3.xlsx). Use it to track async database refactors, shadow-read rollout, latency monitoring, DB matrix tests, and lint clean-up. Keep the sheet in sync with actual status and attach evidence artifacts as each row is completed.

### Async Database Adapter Notes
- Async dual-adapter work is staged under `src/services/database/async-database-service.ts`. This class will replace the current synchronous `DatabaseService` once all consumers are migrated to `await` the new API.
- When updating modules, remove any direct `db.getDB()` usage—replace it with the typed helpers on the async service (e.g., `db.getSyncedContentByEmby1Id`, `db.execute(...)`). Emit `logger.error` with `err.code`, `query`, and `durationMs` whenever a database call fails.
- Shadow-read instrumentation must set the `X-DB-Shadow-Mismatch` header on every response while the async service is soaking. Use `DB_READ_SHADOW=1` in staging, and keep `[DB-SHADOW]` logs enabled until production parity is confirmed.
- 2025-10-06: All server-side consumers now await the async database service—`download-manager`, `file-transfer-service`, `library-drive-mapper`, and `/routes/api.ts` are migrated, shadow-read middleware emits `X-DB-Shadow-Mismatch`, `/api/health` returns `dbLatencyMs`, and `scripts/test-db-matrix.ts` (`npm run test:db-matrix`) provides a dual-adapter CRUD harness (SQLite runs locally; Postgres executes when `DATABASE_URL` is set). Lint clean-up has removed `any` usage from the async database service, Postgres adapter helpers, Emby client, Azure storage mount, and drive manager. Remaining work: extend the async helper pattern to the remaining background services (e.g., `rclone monitor`), configure Postgres matrix runs in CI, and finish typing the outstanding modules (`smart-sync.ts`, `streaming-proxy.ts`, `content-sync.ts`, Google Drive auth helpers) before Phase 3.
- 2025-10-06 (later pass): Verbose `[PG-*]` instrumentation now routes through `logDbAudit`/`logDbError`/`logDbQueryMetrics`, and the Postgres adapter tags every query/error with the new prefix. Background services (`smart-sync`, `streaming-proxy`, `content-sync`, Google Drive helpers) now consume only the async database facade with typed helpers—no remaining `any` usage on the server modules. Captured lint output under `docs/postgres-migration/evidence/phase3/lint-20251006.log`; server files are clean, but the React client still carries unused imports and `any` types that must be resolved before declaring lint parity. `npm run test:db-matrix` passes the SQLite leg (Postgres leg skips until `DATABASE_URL` is exported); track outstanding UI lint debt and the Postgres CI matrix before Phase 3 cutover.
- 2025-10-06 (current): React refactor in progress. Legacy pages moved to `src/client/pages/legacy/` and excluded from ESLint/tsconfig. `EnhancedContentPageFixed.tsx`, `SyncedContentPage.tsx`, `HierarchicalContentPage.tsx`, `LiveSearchWithLibraries.tsx`, `LoginPage.tsx`, `MissingEpisodeFinder.tsx`, `RcloneMonitor.tsx`, and `SettingsPage.tsx` now rely on shared DTOs from `src/client/lib/api.ts` with top-level `any` removed. Remaining lint failures stem from unused state cleanup on a few screens and extensive `any` usage plus `require` calls in `src/routes/api.ts` (4k+ lines) that still needs typing or module refactor before `npm run lint` can pass.
- 2025-10-07: Phase 0 prep kicked off. Captured failing lint snapshot at `docs/postgres-migration/evidence/phase3/lint-20251007-prework.log` (baseline before remediation). Branching will occur once git is reinitialised; plan stored in `fix.pdf` and communicated.

## Commit & Pull Requests
- Follow Conventional Commits (`feat:`, `fix:`, etc.). Document affected env vars, manual steps (mounts, tokens, resets), and attach screenshots or logs for UI or observability tweaks.
- Call out any untested areas—especially flows that rely on live rclone mounts or external Emby servers—so reviewers can plan follow-up validation.

## Recovery Checklist
- After deployment or a server crash, confirm `dist/index.js` exists, run `pm2 restart 0`, and verify the dashboard/API before closing the incident.
- Retain `data/embyconnect.db` backups and keep `.env` secrets rotated when adjusting auth or storage integrations.
