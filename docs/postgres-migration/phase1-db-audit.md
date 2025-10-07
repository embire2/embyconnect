# Phase 1 – Database Entry Point Audit (2025-10-04)

This document summarizes the synchronous SQLite touchpoints identified during Step 1.1 of the PostgreSQL migration plan.

## Artifact Index

- `logs/db-audit.txt` – raw `rg` output covering `db.getDB()` calls, `DatabaseService` instantiations, and direct SQL statements inside long‑running services.
- `docs/postgres-migration/postgresql-migration-plan.xlsx` – canonical four-phase migration workbook.

## Key Findings

1. **Routes Layer**
   - `src/routes/api.ts` uses `db.getDB()` in four places for ad-hoc queries/transactions (e.g. recent series cache, manual transactions). These will need async wrappers and should be moved behind service methods before the adapter swap.

2. **LibraryDriveMapper**
   - Heavy reliance on `db.getDB()` for schema migrations (`PRAGMA table_info`, `ALTER TABLE`) and data retrieval. We must refactor these to adapter-provided helpers (schema-check logic belongs inside migrations in Phase 2.2).

3. **DownloadManager**
   - The download subsystem contains the highest concentration of synchronous SQL. It owns queue hydration, history pagination, error analytics, etc. These will require async equivalents plus batching to avoid blocking the event loop once `pg` is live.

4. **FileTransferService**
   - Occasional direct reads via `db.getDB()` (e.g. bulk job listings). Needs abstraction to avoid tight coupling.

## Next Actions

- Draft async wrapper signatures (`query`, `transaction`, `selectOne`, etc.) that the refactor will expose.
- Prioritize refactoring DownloadManager and LibraryDriveMapper, as they account for ~90% of synchronous calls.
- Keep `DB_DEBUG_VERBOSE` instrumentation enabled during development to trace any call sites we might have missed.

