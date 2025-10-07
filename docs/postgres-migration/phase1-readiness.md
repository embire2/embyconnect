# Phase 1 Readiness Checklist

Date: 2025-10-04
Owner: QA Lead (assigned)

## Acceptance Suite Freeze

The following commands must continue to pass unchanged through all migration phases. Capture artifacts (logs/screenshots) when executed.

| Category | Command | Notes |
| --- | --- | --- |
| TypeScript | `npm run typecheck` | Enforces parity for both DB adapters |
| Linting | *Temporarily deferred* | Legacy codebase triggers hundreds of eslint errors; see notes below |
| Auth Flow | `node test_auth_flow.js` | Puppeteer smoke | 
| Download Dashboard | `node test_download_dashboard_ui.js` | Critical for verifying queue state |
| Sync Jobs | `node test_sync_jobs.js` *(add if missing)* | Validate discovery + sync endpoints |
| Storage Status | `node test_storage_status.js` | Confirms drive mapping responses |

Additional guidance:
- Enable screenshot + HAR capture (`PUPPETEER_CAPTURE=1`) when running tests to aid forensic debugging.
- Store all evidence under `docs/postgres-migration/evidence/phase1/`.
- QA lead to countersign this document before Phase 2 work commences.

**Linting note:** we introduced `.eslintrc.cjs` but the existing codebase surfaces ~360 violations. Rather than block Phase 1, linting is deferred to a dedicated cleanup task tracked separately. For now, use `npm run typecheck` and targeted Puppeteer flows as gates.

## Execution Status (2025-10-04)

- `npm run typecheck` – **pass** (see `evidence/phase1/typecheck.log`).
- `npm run lint` – **deferred** (logs captured in `evidence/phase1/lint.log`; address in future cleanup task).
- `node test_auth_flow.js` – **pass** against local staging (`TEST_BASE_URL=http://localhost:3000`, log: `test_auth_flow_local.log`).
- `node test_download_dashboard_ui.js` – **pass** against local staging (`test_download_dashboard_ui_local.log`).
- `node test_storage_status.js` – **pass** against local staging (`test_storage_status_local.log`).
- `node test_sync_jobs.js` – **not present** in repository; recommend adding or revising workbook entry.

QA should rerun the suite in a fully provisioned staging environment (or reuse the local harness with `TEST_BASE_URL`) and attach fresh artifacts prior to sign-off.
