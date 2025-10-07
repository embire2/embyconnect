# EmbyConnect Lint Remediation Playbook

## Purpose
Document the scoped, repeatable sequence of work required to bring `npm run lint` back to green while keeping the async database migration on track.

## Phase 0 – Preparation (Same Day)
1. **Snapshot the current state**
   - Run `npm run lint > docs/postgres-migration/evidence/phase3/lint-pre-fix.log 2>&1`.
   - Record the current git diff (`git status -sb`, `git diff`).
2. **Create a scratch branch**
   - `git checkout -b chore/lint-remediation-phase1`.
3. **Update shared references**
   - Append status to `AGENTS.md`.
   - Share this plan with the team (link in Slack + ticket).

## Phase 1 – Client Cleanups (½ Day)
1. **EnhancedContentPageFixed**
   - Remove the unused Emby shadow status fetch.
   - Promote `DownloadCandidate`/`SeriesStorageStatus` types to a shared file if reused.
   - Reconcile drive recommendation logic to use the DTO helpers.
2. **HierarchicalContentPage**
   - Drop unused metadata, ensure hooks only run when expanded.
   - Replace inline JSON parsing with typed helper.
3. **LiveSearchWithLibraries**
   - Delete the dormant `selectedDrive` state.
   - Swap conflict dialogs to use `SyncConflict` typing; ensure execute-plan payload uses DTOs.
4. **Login, Settings, MissingEpisodeFinder, RcloneMonitor**
   - Remove unused imports/state, standardise error handling with `extractApiError` helper.
5. **Rerun ESLint (client scope)**
   - `npx eslint src/client --ext .ts,.tsx --max-warnings=0`.
   - Fix any tail warnings immediately.

## Phase 2 – Server Entry-Point Hygiene (30 min)
1. **Convert dynamic require**
   - In `src/index.ts`, replace Azure `require` with `await import()` wrapped in try/catch.
   - Add `type AzureMountModule = typeof import('./services/azure-storage-mount')` helper.
2. **Standardise shutdown hooks**
   - Extract the SIGINT handler into `src/utils/shutdown.ts` for reuse/testing.
3. **Lint check (server core)**
   - `npx eslint src/index.ts src/utils --ext .ts`.

## Phase 3 – API Router Refactor (2–3 Days)
1. **Create Module Boundaries**
   - New directories under `src/routes/modules/` for:
     - `auth`, `content`, `downloads`, `mounts`, `sync`, `emby-proxy`, `movies`, `azure`.
2. **Define Request/Response Contracts**
   - Add `src/routes/types.ts` hosting shared DTOs (`DownloadBatchRequest`, `SyncConflictPayload`, etc.).
   - Ensure each module exports `registerXRoutes(router: Router, deps: Dependencies)`.
3. **Introduce Dependency Container**
   - `src/routes/deps.ts` returning typed handles (db, services, logger).
4. **Incremental Migration**
   - Week 1: move auth + content routes.
   - Week 2: move downloads + sync (largest JSON payload).
   - Week 3: move proxy/movie/azure helpers.
5. **Prune Remaining `require`**
   - Convert to top-level `import` with `esModuleInterop`, or use `await import()`.
6. **Add ESLint Overrides During Migration**
   - Temporarily target `src/routes/api.temp.ts` while modules migrate.
7. **Regression Tests**
   - `npm run test:db-matrix` (SQLite leg) and targeted UI smoke (Download dashboard, LiveSearch).

## Phase 4 – Final Lint & Evidence (½ Day)
1. **Run full lint**
   - `npm run lint` – expect zero errors/warnings.
2. **Archive evidence**
   - Save output to `docs/postgres-migration/evidence/phase3/lint-<date>.log`.
   - Update `AGENTS.md` with completion status.
3. **Branch hygiene**
   - `git add . && git commit -m "chore: finalize lint remediation"`.
   - Push and open PR referencing tracking ticket.
4. **Operational Sign-off**
   - Notify stakeholders that Phase 2 close-out is complete and we’re ready for Phase 3 cutover tasks.

## Responsible Roles
- **Backend Lead:** Phases 2–3 owner.
- **Frontend Lead:** Phase 1 owner.
- **QA/Automation:** Verification + evidence capture.

## Success Criteria
- `npm run lint` exits 0 with no warnings.
- All API modules export typed handlers; no `any` in `src/routes/**`.
- Client bundle free from `any` usage outside DTO definitions.
- Documentation updated (`AGENTS.md`, plan spreadsheets).

## Contingency
If time constraints block the `api.ts` refactor, introduce a short-term ESLint override targeting only the legacy router while the module migration is in progress, but schedule removal within two sprints.
