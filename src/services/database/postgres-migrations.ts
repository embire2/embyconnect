import { PostgresAdapter } from './postgres-adapter';

export async function runCoreMigrations(adapter: PostgresAdapter): Promise<void> {
  await adapter.query(`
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
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      is_synced BOOLEAN DEFAULT FALSE,
      is_enabled BOOLEAN DEFAULT TRUE,
      last_synced TIMESTAMPTZ,
      premiere_date TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS sync_jobs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      started_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      items_processed INTEGER DEFAULT 0,
      items_total INTEGER DEFAULT 0,
      error_message TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      last_login TIMESTAMPTZ
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS sync_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS movie_libraries (
      id SERIAL PRIMARY KEY,
      library_id TEXT NOT NULL UNIQUE,
      library_name TEXT NOT NULL,
      is_selected BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS latest_movies_cache (
      id SERIAL PRIMARY KEY,
      emby1_item_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      library_id TEXT NOT NULL,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      premiere_date TIMESTAMPTZ,
      date_added TIMESTAMPTZ,
      is_on_emby2 BOOLEAN DEFAULT FALSE,
      emby2_item_id TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS custom_drives (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL DEFAULT 'custom',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS download_jobs (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      item_name TEXT NOT NULL,
      series_name TEXT,
      series_id TEXT,
      season_number INTEGER,
      episode_number INTEGER,
      source_url TEXT NOT NULL,
      target_path TEXT NOT NULL,
      target_drive TEXT,
      target_drive_name TEXT,
      library_id TEXT,
      library_name TEXT,
      library_type TEXT,
      file_size BIGINT,
      downloaded_bytes BIGINT DEFAULT 0,
      status TEXT DEFAULT 'pending',
      progress REAL DEFAULT 0,
      speed REAL,
      retry_count INTEGER DEFAULT 0,
      max_retries INTEGER DEFAULT 3,
      error_message TEXT,
      started_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS download_error_log (
      id SERIAL PRIMARY KEY,
      job_id TEXT,
      timestamp TIMESTAMPTZ DEFAULT NOW(),
      error_type TEXT,
      error_code TEXT,
      error_message TEXT,
      stack_trace TEXT,
      item_name TEXT,
      series_name TEXT,
      season_number INTEGER,
      episode_number INTEGER,
      retry_count INTEGER,
      context TEXT
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS download_stats (
      id SERIAL PRIMARY KEY,
      timestamp TIMESTAMPTZ DEFAULT NOW(),
      total_jobs INTEGER,
      completed_jobs INTEGER,
      failed_jobs INTEGER,
      pending_jobs INTEGER,
      active_jobs INTEGER,
      total_bytes_downloaded BIGINT,
      average_speed REAL,
      success_rate REAL
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS file_explorer_mounts (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      remote_name TEXT NOT NULL,
      mount_path TEXT NOT NULL,
      status TEXT DEFAULT 'unmounted',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      last_checked TIMESTAMPTZ
    );
  `);

  await adapter.query(`
    CREATE TABLE IF NOT EXISTS library_drive_mappings (
      id SERIAL PRIMARY KEY,
      library_id TEXT NOT NULL,
      library_name TEXT NOT NULL,
      library_type TEXT NOT NULL,
      drive_path TEXT NOT NULL,
      drive_name TEXT,
      destination_path TEXT,
      priority INTEGER DEFAULT 0,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(library_id, drive_path)
    );
  `);

  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_synced_content_emby1 ON synced_content(emby1_item_id);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_synced_content_emby2 ON synced_content(emby2_item_id);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_synced_content_type ON synced_content(type);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_synced_content_enabled ON synced_content(is_enabled);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_synced_content_series ON synced_content(series_id);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_synced_content_season ON synced_content(season_id);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_synced_content_premiere ON synced_content(premiere_date DESC);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_sync_jobs_status ON sync_jobs(status);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_movie_libraries_selected ON movie_libraries(is_selected);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_latest_movies_library ON latest_movies_cache(library_id);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_latest_movies_date_added ON latest_movies_cache(date_added DESC);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_latest_movies_emby2 ON latest_movies_cache(is_on_emby2);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_custom_drives_path ON custom_drives(path);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_download_jobs_status ON download_jobs(status);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_download_jobs_item_id ON download_jobs(item_id);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_download_error_job ON download_error_log(job_id);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_download_error_timestamp ON download_error_log(timestamp);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_library_drive_active ON library_drive_mappings(library_id, is_active);
  `);
  await adapter.query(`
    CREATE INDEX IF NOT EXISTS idx_file_explorer_remote ON file_explorer_mounts(remote_name);
  `);
}
