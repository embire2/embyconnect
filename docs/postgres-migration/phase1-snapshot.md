# Phase 1 Snapshot (No Git)

Because this repository is not managed with Git, a tarball snapshot has been archived for traceability prior to any Phase 2 changes.

- **Snapshot file**: `docs/postgres-migration/phase1-code-snapshot.tar.gz`
- **Contents**: `src/`, `scripts/`, `public/`, `package.json`, `package-lock.json`
- **Created**: 2025-10-04

To restore the snapshot later:

```bash
cd /path/to/project
rm -rf src scripts public package.json package-lock.json
 tar -xzf docs/postgres-migration/phase1-code-snapshot.tar.gz
```

Keep this archive in sync with any future environment exports if additional assets need to be captured.
