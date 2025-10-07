"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DatabaseService = void 0;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
const logger_1 = require("../utils/logger");
class DatabaseService {
    db;
    constructor(dbPath = './data/embyconnect.db') {
        const dir = path_1.default.dirname(dbPath);
        if (!fs_1.default.existsSync(dir)) {
            fs_1.default.mkdirSync(dir, { recursive: true });
        }
        this.db = new better_sqlite3_1.default(dbPath);
        this.db.pragma('journal_mode = WAL');
        this.initializeTables();
        logger_1.logger.info('Database initialized successfully');
    }
    initializeTables() {
        this.db.exec(`
      CREATE TABLE IF NOT EXISTS synced_content (
        id TEXT PRIMARY KEY,
        emby1_item_id TEXT NOT NULL UNIQUE,
        emby2_item_id TEXT,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        library_id TEXT,
        parent_id TEXT,
        series_id TEXT,
        season_id TEXT,
        path TEXT,
        metadata TEXT NOT NULL,
        is_synced INTEGER DEFAULT 0,
        is_enabled INTEGER DEFAULT 1,
        last_synced TEXT,
        premiere_date TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS sync_jobs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        items_processed INTEGER DEFAULT 0,
        items_total INTEGER DEFAULT 0,
        error_message TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS admin_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        last_login TEXT
      );

      CREATE TABLE IF NOT EXISTS sync_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS movie_libraries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        library_id TEXT NOT NULL UNIQUE,
        library_name TEXT NOT NULL,
        is_selected INTEGER DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS latest_movies_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        emby1_item_id TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        library_id TEXT NOT NULL,
        metadata TEXT NOT NULL,
        premiere_date TEXT,
        date_added TEXT,
        is_on_emby2 INTEGER DEFAULT 0,
        emby2_item_id TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS custom_drives (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL DEFAULT 'custom',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_synced_content_emby1 ON synced_content(emby1_item_id);
      CREATE INDEX IF NOT EXISTS idx_synced_content_emby2 ON synced_content(emby2_item_id);
      CREATE INDEX IF NOT EXISTS idx_synced_content_type ON synced_content(type);
      CREATE INDEX IF NOT EXISTS idx_synced_content_enabled ON synced_content(is_enabled);
      CREATE INDEX IF NOT EXISTS idx_synced_content_series ON synced_content(series_id);
      CREATE INDEX IF NOT EXISTS idx_synced_content_season ON synced_content(season_id);
      CREATE INDEX IF NOT EXISTS idx_synced_content_premiere ON synced_content(premiere_date DESC);
      CREATE INDEX IF NOT EXISTS idx_sync_jobs_status ON sync_jobs(status);
      CREATE INDEX IF NOT EXISTS idx_movie_libraries_selected ON movie_libraries(is_selected);
      CREATE INDEX IF NOT EXISTS idx_latest_movies_library ON latest_movies_cache(library_id);
      CREATE INDEX IF NOT EXISTS idx_latest_movies_date_added ON latest_movies_cache(date_added DESC);
      CREATE INDEX IF NOT EXISTS idx_latest_movies_emby2 ON latest_movies_cache(is_on_emby2);
      CREATE INDEX IF NOT EXISTS idx_custom_drives_path ON custom_drives(path);
    `);
    }
    getAllSyncedContent() {
        return this.db.prepare('SELECT * FROM synced_content ORDER BY created_at DESC, name').all();
    }
    getSyncedContentCount() {
        const result = this.db.prepare('SELECT COUNT(*) as count FROM synced_content').get();
        return result.count;
    }
    getSyncedContentPaginated(limit, offset) {
        return this.db.prepare('SELECT * FROM synced_content ORDER BY created_at DESC, name LIMIT ? OFFSET ?')
            .all(limit, offset);
    }
    getCustomDrives() {
        const rows = this.db.prepare('SELECT * FROM custom_drives ORDER BY created_at DESC').all();
        return rows.map((row) => ({
            id: row.id,
            name: row.name,
            path: row.path,
            type: (row.type || 'custom'),
            created_at: row.created_at
        }));
    }
    getCustomDriveById(id) {
        const row = this.db.prepare('SELECT * FROM custom_drives WHERE id = ?').get(id);
        if (!row) {
            return null;
        }
        return {
            id: row.id,
            name: row.name,
            path: row.path,
            type: (row.type || 'custom'),
            created_at: row.created_at
        };
    }
    createCustomDrive(name, drivePath, type = 'custom') {
        const stmt = this.db.prepare(`
      INSERT INTO custom_drives (name, path, type)
      VALUES (?, ?, ?)
      RETURNING *
    `);
        const row = stmt.get(name, drivePath, type);
        return {
            id: row.id,
            name: row.name,
            path: row.path,
            type: (row.type || 'custom'),
            created_at: row.created_at
        };
    }
    deleteCustomDrive(id) {
        const stmt = this.db.prepare('DELETE FROM custom_drives WHERE id = ?');
        const result = stmt.run(id);
        return result.changes > 0;
    }
    getSeriesWithCounts() {
        return this.db.prepare(`
      SELECT 
        s.*, 
        COUNT(DISTINCT season.emby1_item_id) as season_count,
        COUNT(DISTINCT ep.emby1_item_id) as episode_count
      FROM synced_content s
      LEFT JOIN synced_content season ON season.series_id = s.emby1_item_id AND season.type = 'Season'
      LEFT JOIN synced_content ep ON ep.series_id = s.emby1_item_id AND ep.type = 'Episode'
      WHERE s.type = 'Series'
      GROUP BY s.emby1_item_id
      ORDER BY s.name
    `).all();
    }
    getSeasonsForSeries(seriesId) {
        return this.db.prepare(`
      SELECT 
        s.*,
        COUNT(e.emby1_item_id) as episode_count
      FROM synced_content s
      LEFT JOIN synced_content e ON e.season_id = s.emby1_item_id AND e.type = 'Episode'
      WHERE s.series_id = ? AND s.type = 'Season'
      GROUP BY s.emby1_item_id
      ORDER BY CAST(json_extract(s.metadata, '$.indexNumber') AS INTEGER)
    `).all(seriesId);
    }
    getEpisodesForSeason(seasonId) {
        return this.db.prepare(`
      SELECT * FROM synced_content 
      WHERE season_id = ? AND type = 'Episode'
      ORDER BY CAST(json_extract(metadata, '$.indexNumber') AS INTEGER)
    `).all(seasonId);
    }
    getMoviesSorted() {
        return this.db.prepare(`
      SELECT * FROM synced_content 
      WHERE type = 'Movie'
      ORDER BY 
        CASE WHEN premiere_date IS NOT NULL THEN premiere_date ELSE created_at END DESC,
        name ASC
    `).all();
    }
    toggleSeriesEnabled(seriesId, enabled) {
        const enabledInt = enabled ? 1 : 0;
        // Update series
        this.db.prepare(`
      UPDATE synced_content
      SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP
      WHERE emby1_item_id = ?
    `).run(enabledInt, seriesId);
        // Update all seasons and episodes
        this.db.prepare(`
      UPDATE synced_content
      SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP
      WHERE series_id = ?
    `).run(enabledInt, seriesId);
    }
    toggleSeasonEnabled(seasonId, enabled) {
        const enabledInt = enabled ? 1 : 0;
        // Update season
        this.db.prepare(`
      UPDATE synced_content
      SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP
      WHERE emby1_item_id = ?
    `).run(enabledInt, seasonId);
        // Update all episodes in this season
        this.db.prepare(`
      UPDATE synced_content
      SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP
      WHERE season_id = ?
    `).run(enabledInt, seasonId);
    }
    getSyncedContentByEmby1Id(emby1ItemId) {
        return this.db.prepare('SELECT * FROM synced_content WHERE emby1_item_id = ?').get(emby1ItemId);
    }
    getSyncedContentByEmby2Id(emby2ItemId) {
        return this.db.prepare('SELECT * FROM synced_content WHERE emby2_item_id = ?').get(emby2ItemId);
    }
    getEnabledContent() {
        return this.db.prepare('SELECT * FROM synced_content WHERE is_enabled = 1').all();
    }
    searchContent(query) {
        return this.db.prepare(`
      SELECT * FROM synced_content 
      WHERE LOWER(name) LIKE LOWER(?) 
         OR LOWER(metadata) LIKE LOWER(?)
         OR emby1_item_id LIKE ?
      ORDER BY name
    `).all(`%${query}%`, `%${query}%`, `%${query}%`);
    }
    upsertSyncedContent(content) {
        const existing = this.getSyncedContentByEmby1Id(content.emby1_item_id);
        if (existing) {
            const stmt = this.db.prepare(`
        UPDATE synced_content
        SET name = COALESCE(?, name),
            type = COALESCE(?, type),
            library_id = COALESCE(?, library_id),
            parent_id = COALESCE(?, parent_id),
            path = COALESCE(?, path),
            metadata = COALESCE(?, metadata),
            is_synced = COALESCE(?, is_synced),
            is_enabled = COALESCE(?, is_enabled),
            emby2_item_id = COALESCE(?, emby2_item_id),
            last_synced = COALESCE(?, last_synced),
            updated_at = CURRENT_TIMESTAMP
        WHERE emby1_item_id = ?
      `);
            stmt.run(content.name, content.type, content.library_id, content.parent_id, content.path, content.metadata, content.is_synced ? 1 : 0, content.is_enabled !== undefined ? (content.is_enabled ? 1 : 0) : 1, content.emby2_item_id, content.last_synced, content.emby1_item_id);
        }
        else {
            const id = content.id || `sync_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
            const stmt = this.db.prepare(`
        INSERT INTO synced_content (
          id, emby1_item_id, emby2_item_id, name, type, library_id, 
          parent_id, series_id, season_id, path, metadata, is_synced, is_enabled, last_synced, premiere_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
            stmt.run(id, content.emby1_item_id, content.emby2_item_id || null, content.name, content.type, content.library_id || null, content.parent_id || null, content.series_id || null, content.season_id || null, content.path || null, content.metadata || '{}', content.is_synced ? 1 : 0, content.is_enabled !== undefined ? (content.is_enabled ? 1 : 0) : 1, content.last_synced || null, content.premiere_date || null);
        }
    }
    updateContentSyncStatus(emby1ItemId, isSynced, emby2ItemId) {
        const stmt = this.db.prepare(`
      UPDATE synced_content
      SET is_synced = ?,
          emby2_item_id = COALESCE(?, emby2_item_id),
          last_synced = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP ELSE last_synced END,
          updated_at = CURRENT_TIMESTAMP
      WHERE emby1_item_id = ?
    `);
        stmt.run(isSynced ? 1 : 0, emby2ItemId, isSynced ? 1 : 0, emby1ItemId);
    }
    toggleContentEnabled(id) {
        this.db.prepare(`
      UPDATE synced_content
      SET is_enabled = CASE WHEN is_enabled = 1 THEN 0 ELSE 1 END,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(id);
    }
    deleteContent(id) {
        this.db.prepare('DELETE FROM synced_content WHERE id = ?').run(id);
    }
    createSyncJob() {
        const id = `job_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        this.db.prepare(`
      INSERT INTO sync_jobs (id, status, started_at)
      VALUES (?, 'running', CURRENT_TIMESTAMP)
    `).run(id);
        return id;
    }
    updateSyncJob(id, updates) {
        const fields = [];
        const values = [];
        if (updates.status !== undefined) {
            fields.push('status = ?');
            values.push(updates.status);
        }
        if (updates.items_processed !== undefined) {
            fields.push('items_processed = ?');
            values.push(updates.items_processed);
        }
        if (updates.items_total !== undefined) {
            fields.push('items_total = ?');
            values.push(updates.items_total);
        }
        if (updates.error_message !== undefined) {
            fields.push('error_message = ?');
            values.push(updates.error_message);
        }
        if (updates.completed_at !== undefined) {
            fields.push('completed_at = ?');
            values.push(updates.completed_at);
        }
        if (fields.length > 0) {
            values.push(id);
            this.db.prepare(`
        UPDATE sync_jobs
        SET ${fields.join(', ')}
        WHERE id = ?
      `).run(...values);
        }
    }
    getLatestSyncJob() {
        return this.db.prepare('SELECT * FROM sync_jobs ORDER BY created_at DESC LIMIT 1').get();
    }
    getSyncJobs(limit = 50) {
        return this.db.prepare('SELECT * FROM sync_jobs ORDER BY created_at DESC LIMIT ?').all(limit);
    }
    getAdminUser(username) {
        return this.db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username);
    }
    createAdminUser(username, passwordHash) {
        const id = `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        this.db.prepare(`
      INSERT INTO admin_users (id, username, password_hash)
      VALUES (?, ?, ?)
    `).run(id, username, passwordHash);
    }
    updateAdminLastLogin(username) {
        this.db.prepare(`
      UPDATE admin_users
      SET last_login = CURRENT_TIMESTAMP
      WHERE username = ?
    `).run(username);
    }
    getSetting(key) {
        const result = this.db.prepare('SELECT value FROM sync_settings WHERE key = ?').get(key);
        return result?.value;
    }
    setSetting(key, value) {
        this.db.prepare(`
      INSERT INTO sync_settings (key, value)
      VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = CURRENT_TIMESTAMP
    `).run(key, value, value);
    }
    // Movie library management methods
    getMovieLibraries() {
        return this.db.prepare(`
      SELECT * FROM movie_libraries 
      ORDER BY library_name
    `).all();
    }
    getSelectedMovieLibraries() {
        return this.db.prepare(`
      SELECT * FROM movie_libraries 
      WHERE is_selected = 1
      ORDER BY library_name
    `).all();
    }
    upsertMovieLibrary(libraryId, libraryName, isSelected = false) {
        const existing = this.db.prepare('SELECT * FROM movie_libraries WHERE library_id = ?').get(libraryId);
        if (existing) {
            this.db.prepare(`
        UPDATE movie_libraries 
        SET library_name = ?, is_selected = ?, updated_at = CURRENT_TIMESTAMP
        WHERE library_id = ?
      `).run(libraryName, isSelected ? 1 : 0, libraryId);
        }
        else {
            this.db.prepare(`
        INSERT INTO movie_libraries (library_id, library_name, is_selected)
        VALUES (?, ?, ?)
      `).run(libraryId, libraryName, isSelected ? 1 : 0);
        }
    }
    updateMovieLibrarySelection(libraryId, isSelected) {
        this.db.prepare(`
      UPDATE movie_libraries 
      SET is_selected = ?, updated_at = CURRENT_TIMESTAMP
      WHERE library_id = ?
    `).run(isSelected ? 1 : 0, libraryId);
    }
    // Latest movies cache management
    cacheLatestMovies(movies) {
        // Clear existing cache
        this.db.prepare('DELETE FROM latest_movies_cache').run();
        // Insert new movies
        const insertStmt = this.db.prepare(`
      INSERT INTO latest_movies_cache (
        emby1_item_id, name, library_id, metadata, premiere_date, date_added
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);
        const transaction = this.db.transaction((movies) => {
            for (const movie of movies) {
                // Determine library_id from movie data
                let libraryId = movie.ParentId || movie.LibraryId;
                // If still null, try to find it from the query context
                if (!libraryId && movie.ParentIds && movie.ParentIds.length > 0) {
                    libraryId = movie.ParentIds[0]; // Use the first parent ID as library ID
                }
                // Log for debugging if library_id is still missing
                if (!libraryId) {
                    console.log('WARNING: Missing library_id for movie:', movie.Name, 'Movie object keys:', Object.keys(movie));
                    libraryId = 'unknown'; // Fallback to prevent constraint failure
                }
                insertStmt.run(movie.Id, movie.Name, libraryId, JSON.stringify(movie), movie.PremiereDate || null, movie.DateCreated || new Date().toISOString());
            }
        });
        transaction(movies);
    }
    getLatestMoviesCache(limit = 100) {
        return this.db.prepare(`
      SELECT 
        lmc.*,
        CASE 
          WHEN lmc.is_on_emby2 = 1 THEN 1 
          ELSE 0 
        END as is_on_emby2,
        ml.library_name
      FROM latest_movies_cache lmc
      LEFT JOIN movie_libraries ml ON ml.library_id = lmc.library_id
      ORDER BY lmc.date_added DESC
      LIMIT ?
    `).all(limit);
    }
    updateMovieEmby2Status(emby1ItemId, isOnEmby2, emby2ItemId) {
        this.db.prepare(`
      UPDATE latest_movies_cache 
      SET is_on_emby2 = ?, emby2_item_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE emby1_item_id = ?
    `).run(isOnEmby2 ? 1 : 0, emby2ItemId || null, emby1ItemId);
    }
    searchLatestMovies(query) {
        return this.db.prepare(`
      SELECT 
        lmc.*,
        CASE 
          WHEN lmc.is_on_emby2 = 1 THEN 1 
          ELSE 0 
        END as is_on_emby2,
        ml.library_name
      FROM latest_movies_cache lmc
      LEFT JOIN movie_libraries ml ON ml.library_id = lmc.library_id
      WHERE LOWER(lmc.name) LIKE LOWER(?) 
         OR LOWER(lmc.metadata) LIKE LOWER(?)
      ORDER BY lmc.date_added DESC
    `).all(`%${query}%`, `%${query}%`);
    }
    close() {
        this.db.close();
    }
    // Get direct access to database for advanced operations
    getDB() {
        return this.db;
    }
}
exports.DatabaseService = DatabaseService;
//# sourceMappingURL=database.js.map