# Environment Snapshot – Phase 1 (2025-10-04)

> Sanitized reference of current runtime configuration prior to the PostgreSQL migration. Secrets are redacted; full values are stored in the password manager per SOP.

| Variable | Value (sanitized) | Notes |
| --- | --- | --- |
| `EMBY1_URL` | `https://29265.brr.savethecdn.com` | Source Emby 1 endpoint |
| `EMBY1_API_KEY` | `79af4676cf7e4f2085…` | Rotate post-migration window |
| `EMBY2_URL` | `http://emby2.wrightliving.co.za:8096` | Destination Emby 2 |
| `EMBY2_API_KEY` | `cc019903c8dd49e096…` | |
| `PORT` | `3000` | Express listener |
| `ADMIN_USERNAME` | `ceo@openweb.co.za` | |
| `ADMIN_PASSWORD` | `********` | Redacted |
| `JWT_SECRET` | `470dfd9ae78d73…` | Keep synced between nodes |
| `DATABASE_PATH` | `./data/embyconnect.db` | Legacy SQLite location |
| `DATABASE_URL` | `postgres://neondb_owner:********@userza1004.openweb.direct:5432/embyconnect` | Percent-encoded password (`!` → `%21`) |
| `DATABASE_CLIENT` | `sqlite` | Will flip to `postgres` during Phase 3 |
| `PGSSLMODE` | `require` | Needed for external Neon-like hosts |
| `DB_DEBUG_VERBOSE` | `0` | Enable (`1`) during instrumentation |
| `SYNC_INTERVAL_MINUTES` | `30` | |
| `ENABLE_AUTO_SYNC` | `true` | |
| `DASHBOARD_URL` | `https://emby.openweb.live` | |
| `LOG_LEVEL` | `debug` | Ensures verbose winston output |

## Actions Completed
- `.env.example` will be updated to document new variables (`DATABASE_URL`, `DATABASE_CLIENT`, `PGSSLMODE`, `DB_DEBUG_VERBOSE`).
- A runtime validation script (`npm run diagnose:db`) will assert these variables before any migration work in each environment.

