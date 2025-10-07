# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Critical Build & Deploy Workflow

**ALWAYS compile TypeScript before restarting PM2:**
```bash
npx tsc && pm2 restart embyconnect
```

**Verify deployment after changes:**
```bash
curl -s https://embyconnect.openweb.live/api/health
```

## Common Commands

```bash
# Development
npm run dev              # Start backend in dev mode (with tsx watch)
npm run dev:frontend     # Start Vite frontend dev server
npm run build           # Compile TypeScript + build frontend
npm run lint            # Run ESLint
npm run typecheck       # Type checking without emit

# Production (PM2)
npx tsc && pm2 restart embyconnect  # Compile and restart
pm2 logs embyconnect --lines 50     # View recent logs
pm2 status                           # Check process status

# Database inspection
sqlite3 /root/embyconnect/data/embyconnect.db "SELECT status, COUNT(*) FROM download_jobs GROUP BY status;"
sqlite3 /root/embyconnect/data/embyconnect.db ".tables"  # List all tables
```

## Architecture Overview

### Tech Stack
- **Backend**: Node.js/Express with TypeScript (port 3000)
- **Frontend**: React + Vite + TailwindCSS
- **Database**: SQLite (`/root/embyconnect/data/embyconnect.db`)
- **Process Manager**: PM2 (process name: `embyconnect`)
- **Reverse Proxy**: Nginx → https://embyconnect.openweb.live

### Core Services

1. **EmbyClient** (`src/services/emby-client.ts`): Handles API communication with both Emby servers
2. **DownloadManager** (`src/services/download-manager.ts`): Queue-based download system with retry logic
3. **ContentSyncService** (`src/services/content-sync.ts`): Manages content discovery and synchronization
4. **DatabaseService** (`src/services/database.ts`): SQLite wrapper using better-sqlite3
5. **AuthService** (`src/services/auth.ts`): JWT-based authentication

### Key Implementation Details

- **Database Schema**: Uses snake_case columns (e.g., `item_name`, `target_path`)
- **TypeScript Models**: Use camelCase properties - always map with aliases in SQL queries
- **Download Path**: `/mnt/emby-realitytv` (network mount for content storage)
- **Concurrent Downloads**: Limited to 4 simultaneous transfers
- **CDN Limitation**: Emby1 is behind a CDN that doesn't support individual item fetching - use MediaSources from search results

### Frontend Routes
- `/admin` - Main dashboard
- `/live-search` - Search and download from Emby1
- `/downloads` - Download queue management
- `/content` - **Enhanced Content Page** with Series/Movies search and duplicate detection
- `/settings` - User settings

## Environment Configuration

Key environment variables in `.env`:
- `EMBY1_URL` / `EMBY1_API_KEY` - Source server (behind CDN)
- `EMBY2_URL` / `EMBY2_API_KEY` - Destination server
- `DATABASE_PATH` - SQLite database location
- `JWT_SECRET` - Authentication secret

## Recent Enhancements

### Enhanced Content Page Features
- **Series Search & Management**: Added Series search functionality with proper drill-down into seasons
- **Season Selection**: Individual seasons can be selected for download (not just series-wide checkboxes)
- **Episode Count Display**: Shows actual episode counts from Emby 1 for each season
- **Duplicate Detection**:
  - Checks which seasons already exist on Emby 2 before download
  - Checks which movies already exist on Emby 2 to prevent duplicates
  - Visual indicators (green badges, borders) for items already on Emby 2
- **Unified Search**: Search for both Movies and Series from single interface

### API Enhancements
- **New Endpoints**:
  - `/api/emby/series/check-seasons` - Check season status on Emby 2
  - `/api/emby/movies/check-duplicates` - Check movie duplicates on Emby 2
- **EmbyClient Updates**:
  - Added `findSeriesByName()` and `findMovieByName()` methods
  - Enhanced `getSeasons()` to include episode counts

## Troubleshooting

### 502 Bad Gateway
1. TypeScript not compiled: `npx tsc`
2. PM2 crashed: `pm2 logs embyconnect --err`
3. Check local access: `curl http://localhost:3000/api/health`

### Blank Page Issues
1. **Authentication Problems**: Check browser localStorage for valid token
2. **React Query Errors**: Check browser console for failed API calls
3. **Component Rendering**: Ensure all required data loads properly

### Downloads Not Working
1. Check mount: `mount | grep emby-realitytv`
2. Check queue: `sqlite3 data/embyconnect.db "SELECT * FROM download_jobs WHERE status='pending';"`
3. Check logs: `pm2 logs embyconnect --lines 100`

### Database Issues
- Column name mismatch: Remember snake_case in DB, camelCase in TS
- Reset database: Delete `/root/embyconnect/data/embyconnect.db` and restart

### Authentication Issues
- **Login Credentials**: Admin users in `admin_users` table
- **Token Validation**: Tokens validated against `/api/movies/libraries` endpoint
- **Loading States**: App shows loading spinner during auth check

## Network Mount

The network drive must be mounted for downloads to work:
```bash
# Check mount
mount | grep emby-realitytv

# Manual mount if needed
sudo mount -t cifs //embyconnect.openweb.direct/RealityTV /mnt/emby-realitytv \
  -o credentials=/etc/smbcredentials,uid=1000,gid=1000,iocharset=utf8,file_mode=0777,dir_mode=0777
```

## Current Status (2025-09-13)

### Known Issues
- **Authentication System**: Temporarily bypassed for testing - needs proper token validation restored
- **Enhanced Content Page**: Recently implemented with duplicate detection for both movies and series

### Recent Work
1. ✅ Added Series search functionality with season drill-down
2. ✅ Implemented movie and season duplicate detection against Emby 2
3. ✅ Enhanced UI with visual indicators for existing content
4. 🔧 Debugging blank page issue - authentication system temporarily simplified for testing

### Next Steps
- Restore proper authentication with loading states once page loading is confirmed working
- Test all Enhanced Content Page functionality with real authentication
- We do not ever want to use demo data.  Make sure the system works with real Emby 1 and Emby 2 data and that we are able to download Movies and Series on https://emby.openweb.live/content - Thoroughly test your fixes and make sure it works.  Series must allow us to download individual seasons too.