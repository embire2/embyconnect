import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { AsyncLocalStorage } from 'async_hooks';
import { logger } from '../../utils/logger';
import { logDbAudit, logDbError, logDbQueryMetrics } from '../../utils/dbInstrumentation';
import { PostgresAdapter } from './postgres-adapter';
import { runCoreMigrations } from './postgres-migrations';
import type { EmbyItem } from '../../types/emby';

export type DatabaseClient = 'sqlite' | 'postgres';

export interface SyncedContent {
  id: string;
  emby1_item_id: string;
  emby2_item_id?: string;
  name: string;
  type: string;
  library_id?: string;
  parent_id?: string;
  series_id?: string;
  season_id?: string;
  path?: string;
  metadata: string;
  is_synced: boolean;
  is_enabled: boolean;
  last_synced?: string;
  created_at: string;
  updated_at: string;
  season_count?: number;
  episode_count?: number;
  premiere_date?: string;
  target_library_name?: string;
}

export interface SyncJob {
  id: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'migration';
  started_at?: string;
  completed_at?: string;
  items_processed: number;
  items_total: number;
  error_message?: string;
  created_at: string;
}

export interface AdminUser {
  id: string;
  username: string;
  password_hash: string;
  created_at: string;
  last_login?: string;
}

export interface CustomDrive {
  id: number;
  name: string;
  path: string;
  type: 'network' | 'gdrive' | 'local' | 'custom';
  created_at: string;
}

export interface MovieLibraryRecord {
  id: number;
  library_id: string;
  library_name: string;
  is_selected: boolean;
  created_at: string;
  updated_at: string;
}

export interface LatestMovieCacheRecord {
  id: number;
  emby1_item_id: string;
  name: string;
  library_id: string;
  metadata: string;
  premiere_date?: string;
  date_added?: string;
  is_on_emby2: boolean;
  emby2_item_id?: string;
  library_name?: string;
  created_at?: string;
  updated_at?: string;
}

export interface LibraryDriveMappingRecord {
  id: number;
  libraryId: string;
  libraryName: string;
  libraryType: string;
  drivePath: string;
  driveName?: string;
  destinationPath?: string | null;
  priority: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryDriveMappingInput {
  libraryId: string;
  libraryName: string;
  libraryType: string;
  drivePath: string;
  driveName?: string | null;
  destinationPath?: string | null;
  priority?: number;
  isActive?: boolean;
}

interface QueryLogEntry {
  source: string;
  text: string;
  params?: unknown[];
  durationMs: number;
  rowCount?: number;
  errorCode?: string;
  occurredAt: string;
}

interface ShadowContext {
  shadowMismatch: boolean;
}

type QueryParams = ReadonlyArray<unknown>;
type SqlRow = Record<string, unknown>;

const LATENCY_WINDOW = 50;

export class DatabaseService {
  private readonly client: DatabaseClient;
  private sqlite?: Database.Database;
  private postgres?: PostgresAdapter;
  private shadow?: PostgresAdapter;
  private ready: Promise<void>;
  private lastQuery?: QueryLogEntry;
  private latencyMetrics: number[] = [];
  private readonly context = new AsyncLocalStorage<ShadowContext>();
  private globalShadowMismatch = false;

  constructor(private readonly sqlitePath: string = process.env.DATABASE_PATH || './data/embyconnect.db') {
    this.client = process.env.DATABASE_CLIENT === 'postgres' ? 'postgres' : 'sqlite';
    this.ready = this.initialize();
    if (process.env.DB_READ_SHADOW === '1' && process.env.DATABASE_URL) {
      this.shadow = new PostgresAdapter(process.env.DATABASE_URL);
      this.shadow.connect().catch((error) => {
        logger.warn('[DB-SHADOW] Failed to connect shadow Postgres adapter', {
          error: error instanceof Error ? error.message : error,
        });
      });
    }
  }

  static async create(sqlitePath?: string): Promise<DatabaseService> {
    const service = new DatabaseService(sqlitePath);
    await service.ready;
    return service;
  }

  getClientType(): DatabaseClient {
    return this.client;
  }

  getLastQuery(): QueryLogEntry | undefined {
    return this.lastQuery;
  }

  getAverageLatencyMs(): number | undefined {
    if (this.latencyMetrics.length === 0) {
      return undefined;
    }
    const total = this.latencyMetrics.reduce((acc, val) => acc + val, 0);
    return Math.round(total / this.latencyMetrics.length);
  }

  runWithRequestContext(handler: () => void): void {
    this.context.run({ shadowMismatch: false }, handler);
  }

  consumeShadowMismatchFlag(): boolean {
    const store = this.context.getStore();
    if (store) {
      const flag = store.shadowMismatch;
      store.shadowMismatch = false;
      return flag;
    }
    const flag = this.globalShadowMismatch;
    this.globalShadowMismatch = false;
    return flag;
  }

  async close(): Promise<void> {
    if (this.sqlite) {
      this.sqlite.close();
    }
    if (this.postgres) {
      await this.postgres.close();
    }
    if (this.shadow) {
      await this.shadow.close();
    }
  }

  private async initialize(): Promise<void> {
    if (this.client === 'postgres') {
      const connectionString = process.env.DATABASE_URL;
      if (!connectionString) {
        throw new Error('DATABASE_URL must be defined when DATABASE_CLIENT=postgres');
      }
      const url = new URL(connectionString);
      this.postgres = new PostgresAdapter(connectionString);
      logger.info('[DatabaseService] Connecting to Postgres', {
        host: url.hostname,
        database: url.pathname.replace(/^\//, ''),
        sslMode: process.env.PGSSLMODE || 'default',
      });
      await this.postgres.connect();
      logger.info('[DatabaseService] Running core migrations on Postgres');
      await runCoreMigrations(this.postgres);
      logger.info('[DatabaseService] Core migrations completed');
      await this.ensureLibraryDriveMappingSchema();
      await this.ensureDownloadJobSchema();
    } else {
      const dir = path.dirname(this.sqlitePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      this.sqlite = new Database(this.sqlitePath);
      this.sqlite.pragma('journal_mode = WAL');
      this.initializeSqliteSchema();
      await this.ensureLibraryDriveMappingSchema();
      await this.ensureDownloadJobSchema();
      logger.info('[DatabaseService] SQLite initialized', { dbPath: path.resolve(this.sqlitePath) });
    }
  }

  private initializeSqliteSchema(): void {
    if (!this.sqlite) {
      return;
    }
    this.sqlite.exec(`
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

      CREATE TABLE IF NOT EXISTS library_drive_mappings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        library_id TEXT NOT NULL,
        library_name TEXT NOT NULL,
        library_type TEXT NOT NULL,
        drive_path TEXT NOT NULL,
        drive_name TEXT,
        destination_path TEXT,
        priority INTEGER DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(library_id, drive_path)
      );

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
        file_size INTEGER,
        downloaded_bytes INTEGER DEFAULT 0,
        status TEXT DEFAULT 'pending',
        progress REAL DEFAULT 0,
        speed REAL,
        retry_count INTEGER DEFAULT 0,
        max_retries INTEGER DEFAULT 3,
        error_message TEXT,
        started_at TEXT,
        completed_at TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS download_error_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT,
        timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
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

      CREATE TABLE IF NOT EXISTS download_stats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
        total_jobs INTEGER,
        completed_jobs INTEGER,
        failed_jobs INTEGER,
        pending_jobs INTEGER,
        active_jobs INTEGER,
        total_bytes_downloaded INTEGER,
        average_speed REAL,
        success_rate REAL
      );

      CREATE TABLE IF NOT EXISTS file_explorer_mounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        remote_name TEXT NOT NULL,
        mount_path TEXT NOT NULL,
        status TEXT DEFAULT 'unmounted',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        last_checked TEXT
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
      CREATE INDEX IF NOT EXISTS idx_library_drive_active ON library_drive_mappings(library_id, is_active);
      CREATE INDEX IF NOT EXISTS idx_download_jobs_status ON download_jobs(status);
      CREATE INDEX IF NOT EXISTS idx_download_jobs_item_id ON download_jobs(item_id);
      CREATE INDEX IF NOT EXISTS idx_error_log_job_id ON download_error_log(job_id);
      CREATE INDEX IF NOT EXISTS idx_error_log_timestamp ON download_error_log(timestamp);
    `);
  }

  private async ensureLibraryDriveMappingSchema(): Promise<void> {
    if (this.client === 'postgres') {
      if (!this.postgres) {
        return;
      }
      await this.postgres.query(
        `ALTER TABLE library_drive_mappings
         ADD COLUMN IF NOT EXISTS destination_path TEXT`
      );
    } else if (this.sqlite) {
      const columns = this.sqlite.prepare("PRAGMA table_info('library_drive_mappings')").all() as Array<{ name: string }>;
      const hasDestination = columns.some((column) => column.name === 'destination_path');
      if (!hasDestination) {
        this.sqlite.exec('ALTER TABLE library_drive_mappings ADD COLUMN destination_path TEXT');
      }
    }
  }

  private async ensureDownloadJobSchema(): Promise<void> {
    if (this.client === 'postgres') {
      if (!this.postgres) {
        return;
      }
      await this.postgres.query(`
        ALTER TABLE download_jobs ADD COLUMN IF NOT EXISTS target_drive_name TEXT
      `);
      await this.postgres.query(`
        ALTER TABLE download_jobs ADD COLUMN IF NOT EXISTS library_id TEXT
      `);
      await this.postgres.query(`
        ALTER TABLE download_jobs ADD COLUMN IF NOT EXISTS library_name TEXT
      `);
      await this.postgres.query(`
        ALTER TABLE download_jobs ADD COLUMN IF NOT EXISTS library_type TEXT
      `);
      await this.postgres.query(`
        ALTER TABLE download_jobs ADD COLUMN IF NOT EXISTS series_id TEXT
      `);
    } else if (this.sqlite) {
      const columns = this.sqlite.prepare("PRAGMA table_info('download_jobs')").all() as Array<{ name: string }>;
      const ensureColumn = (name: string, alterSql: string) => {
        if (!columns.some((column) => column.name === name)) {
          this.sqlite!.exec(alterSql);
        }
      };

      ensureColumn('target_drive', 'ALTER TABLE download_jobs ADD COLUMN target_drive TEXT');
      ensureColumn('target_drive_name', 'ALTER TABLE download_jobs ADD COLUMN target_drive_name TEXT');
      ensureColumn('library_id', 'ALTER TABLE download_jobs ADD COLUMN library_id TEXT');
      ensureColumn('library_name', 'ALTER TABLE download_jobs ADD COLUMN library_name TEXT');
      ensureColumn('library_type', 'ALTER TABLE download_jobs ADD COLUMN library_type TEXT');
      ensureColumn('series_id', 'ALTER TABLE download_jobs ADD COLUMN series_id TEXT');
    }
  }

  private convertPlaceholders(query: string): string {
    if (this.client !== 'postgres') {
      return query;
    }
    let index = 0;
    return query.replace(/\?/g, () => `$${++index}`);
  }

  private booleanParam(value: boolean): boolean | number {
    return this.client === 'postgres' ? value : value ? 1 : 0;
  }

  private recordQuery(entry: QueryLogEntry): void {
    this.lastQuery = entry;
    this.latencyMetrics.push(entry.durationMs);
    if (this.latencyMetrics.length > LATENCY_WINDOW) {
      this.latencyMetrics.shift();
    }
    logDbQueryMetrics({
      source: entry.source,
      text: entry.text,
      params: entry.params,
      durationMs: entry.durationMs,
      rowCount: entry.rowCount ?? 0,
      client: this.client,
    });
  }

  private extractErrorCode(error: unknown): string | undefined {
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const code = (error as { code?: unknown }).code;
      return typeof code === 'string' ? code : String(code);
    }
    return undefined;
  }

  private markShadowMismatch(details: Record<string, unknown>): void {
    const store = this.context.getStore();
    if (store) {
      store.shadowMismatch = true;
    } else {
      this.globalShadowMismatch = true;
    }
    logger.warn('[DB-SHADOW] Result mismatch detected', details);
  }

  private async runShadowQuery(mode: 'all' | 'run', query: string, params: QueryParams, primary: unknown): Promise<void> {
    if (!this.shadow || this.client !== 'sqlite') {
      return;
    }
    try {
      const shadowQuery = this.convertPlaceholders(query);
      if (mode === 'all') {
        const shadowResult = await this.shadow.query(shadowQuery, params);
        if (!this.resultsMatch(primary, shadowResult.rows)) {
          this.markShadowMismatch({ query, params });
        }
      } else {
        const shadowResult = await this.shadow.query(shadowQuery, params);
        const sqliteChanges = typeof primary === 'number' ? primary : 0;
        const pgRowCount = shadowResult.rowCount ?? 0;
        if (sqliteChanges !== pgRowCount) {
          this.markShadowMismatch({ query, params, sqliteChanges, pgRowCount });
        }
      }
    } catch (error) {
      logger.error('[DB-SHADOW] Shadow query failed', {
        query,
        params,
        error: error instanceof Error ? error.message : error,
      });
    }
  }

  private resultsMatch(primary: unknown, shadow: unknown): boolean {
    const canonicalize = (value: unknown): unknown => {
      if (Array.isArray(value)) {
        return value.map((item) => canonicalize(item));
      }
      if (value && typeof value === 'object' && !(value instanceof Date)) {
        const record = value as Record<string, unknown>;
        const sorted: Record<string, unknown> = {};
        Object.keys(record)
          .sort()
          .forEach((key) => {
            sorted[key] = canonicalize(record[key]);
          });
        return sorted;
      }
      if (value instanceof Date) {
        return value.toISOString();
      }
      return value ?? null;
    };

    try {
      const primaryNormalized = JSON.stringify(canonicalize(primary));
      const shadowNormalized = JSON.stringify(canonicalize(shadow));
      return primaryNormalized === shadowNormalized;
    } catch (error) {
      logger.error('[DB-SHADOW] Failed to normalize results', {
        error: error instanceof Error ? error.message : error,
      });
      return false;
    }
  }

  private decodeMetadata(raw: unknown): string {
    if (typeof raw === 'string') {
      return raw;
    }
    try {
      return JSON.stringify(raw ?? {});
    } catch (error) {
      logger.warn('[DatabaseService] Failed to encode metadata', {
        error: error instanceof Error ? error.message : error,
      });
      return '{}';
    }
  }

  private encodeMetadata(value: string | object | undefined): unknown {
    if (value === undefined || value === null || value === '') {
      return this.client === 'postgres' ? {} : '{}';
    }
    if (typeof value === 'string') {
      if (this.client === 'postgres') {
        try {
          return JSON.parse(value);
        } catch (error) {
          logger.warn('[DatabaseService] Failed to parse metadata JSON string', {
            snippet: value.slice(0, 128),
            error: error instanceof Error ? error.message : error,
          });
          return { raw: value };
        }
      }
      return value;
    }
    return this.client === 'postgres' ? value : JSON.stringify(value);
  }

  private metadataIndexExpression(alias: string, key: string): string {
    return this.client === 'postgres'
      ? `CAST((${alias}.metadata->>'${key}') AS INTEGER)`
      : `CAST(json_extract(${alias}.metadata, '$.${key}') AS INTEGER)`;
  }

  private metadataTextExpression(alias: string): string {
    return this.client === 'postgres' ? `${alias}.metadata::text` : `${alias}.metadata`;
  }

  private getString(row: SqlRow, key: string): string | undefined {
    const value = row[key];
    if (typeof value === 'string') {
      return value;
    }
    if (value === undefined || value === null) {
      return undefined;
    }
    return String(value);
  }

  private getNumber(row: SqlRow, key: string): number | undefined {
    const value = row[key];
    if (value === undefined || value === null) {
      return undefined;
    }
    const numeric = typeof value === 'number' ? value : Number(value);
    return Number.isNaN(numeric) ? undefined : numeric;
  }

  private toBoolean(value: unknown): boolean {
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'number') {
      return value === 1;
    }
    if (typeof value === 'string') {
      return value === '1' || value.toLowerCase() === 'true';
    }
    return Boolean(value);
  }

  private toIsoString(value: unknown): string | undefined {
    if (value === undefined || value === null) {
      return undefined;
    }
    if (typeof value === 'string') {
      return value;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }

  private mapSyncedContent(row: SqlRow): SyncedContent {
    const id = this.getString(row, 'id');
    const emby1Id = this.getString(row, 'emby1_item_id');
    const name = this.getString(row, 'name');
    const type = this.getString(row, 'type');

    if (!id || !emby1Id || !name || !type) {
      throw new Error('Synced content row is missing required fields');
    }

    return {
      id,
      emby1_item_id: emby1Id,
      emby2_item_id: this.getString(row, 'emby2_item_id'),
      name,
      type,
      library_id: this.getString(row, 'library_id'),
      parent_id: this.getString(row, 'parent_id'),
      series_id: this.getString(row, 'series_id'),
      season_id: this.getString(row, 'season_id'),
      path: this.getString(row, 'path'),
      metadata: this.decodeMetadata(row.metadata),
      is_synced: this.toBoolean(row.is_synced),
      is_enabled: this.toBoolean(row.is_enabled),
      last_synced: this.toIsoString(row.last_synced),
      created_at: this.toIsoString(row.created_at) ?? new Date().toISOString(),
      updated_at: this.toIsoString(row.updated_at) ?? new Date().toISOString(),
      season_count: this.getNumber(row, 'season_count'),
      episode_count: this.getNumber(row, 'episode_count'),
      premiere_date: this.toIsoString(row.premiere_date),
      target_library_name: this.getString(row, 'target_library_name'),
    };
  }

  private mapSyncJob(row: SqlRow): SyncJob {
    return {
      id: this.getString(row, 'id') ?? 'unknown-sync-job',
      status: (this.getString(row, 'status') as SyncJob['status']) ?? 'pending',
      started_at: this.toIsoString(row.started_at),
      completed_at: this.toIsoString(row.completed_at),
      items_processed: this.getNumber(row, 'items_processed') ?? 0,
      items_total: this.getNumber(row, 'items_total') ?? 0,
      error_message: this.getString(row, 'error_message'),
      created_at: this.toIsoString(row.created_at) ?? new Date().toISOString(),
    };
  }

  private mapAdminUser(row: SqlRow): AdminUser {
    return {
      id: this.getString(row, 'id') ?? 'unknown-admin',
      username: this.getString(row, 'username') ?? 'unknown',
      password_hash: this.getString(row, 'password_hash') ?? '',
      created_at: this.toIsoString(row.created_at) ?? new Date().toISOString(),
      last_login: this.toIsoString(row.last_login),
    };
  }

  private mapLibraryDriveMapping(row: SqlRow): LibraryDriveMappingRecord {
    return {
      id: this.getNumber(row, 'id') ?? 0,
      libraryId: this.getString(row, 'library_id') ?? '',
      libraryName: this.getString(row, 'library_name') ?? '',
      libraryType: this.getString(row, 'library_type') ?? '',
      drivePath: this.getString(row, 'drive_path') ?? '',
      driveName: this.getString(row, 'drive_name'),
      destinationPath: this.getString(row, 'destination_path') ?? null,
      priority: this.getNumber(row, 'priority') ?? 0,
      isActive: this.toBoolean(row.is_active),
      createdAt: this.toIsoString(row.created_at) ?? new Date().toISOString(),
      updatedAt: this.toIsoString(row.updated_at) ?? new Date().toISOString(),
    };
  }

  private resolveLibraryId(movie: Partial<EmbyItem> & Record<string, unknown>): string {
    const parentId = typeof movie.ParentId === 'string' ? movie.ParentId : undefined;
    const libraryId = typeof movie.LibraryId === 'string' ? movie.LibraryId : parentId;

    if (libraryId) {
      return libraryId;
    }

    const parentIds = Array.isArray(movie.ParentIds)
      ? (movie.ParentIds as unknown[]).filter((id): id is string => typeof id === 'string')
      : [];

    return parentIds[0] ?? 'unknown';
  }

  private async queryAll<T = unknown>(
    source: string,
    query: string,
    params: QueryParams = [],
    mapper?: (row: SqlRow) => T
  ): Promise<T[]> {
    await this.ready;
    const finalQuery = this.convertPlaceholders(query);
    const startedAt = Date.now();

    try {
      let rows: SqlRow[] = [];
      if (this.client === 'postgres') {
        const result = await this.postgres!.query(finalQuery, params);
        rows = result.rows as SqlRow[];
        this.recordQuery({
          source,
          text: finalQuery,
          params,
          durationMs: Date.now() - startedAt,
          rowCount: result.rowCount ?? rows.length,
          occurredAt: new Date().toISOString(),
        });
      } else {
        const stmt = this.sqlite!.prepare(finalQuery);
        rows = stmt.all(...params) as SqlRow[];
        this.recordQuery({
          source,
          text: finalQuery,
          params,
          durationMs: Date.now() - startedAt,
          rowCount: rows.length,
          occurredAt: new Date().toISOString(),
        });
        await this.runShadowQuery('all', query, params, rows);
      }

      return mapper ? rows.map((row) => mapper(row)) : (rows as unknown as T[]);
    } catch (error) {
      const duration = Date.now() - startedAt;
      this.lastQuery = {
        source,
        text: finalQuery,
        params,
        durationMs: duration,
        errorCode: this.extractErrorCode(error),
        occurredAt: new Date().toISOString(),
      };
      logDbError(source, error, { query: finalQuery, params, durationMs: duration }, this.client);
      logger.error('[DatabaseService] Query failed', {
        source,
        query: finalQuery,
        params,
        durationMs: duration,
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
      });
      throw error;
    }
  }

  private async queryGet<T = unknown>(
    source: string,
    query: string,
    params: QueryParams = [],
    mapper?: (row: SqlRow) => T
  ): Promise<T | undefined> {
    const rows = await this.queryAll(source, query, params, mapper);
    return rows[0];
  }

  private async execute(source: string, query: string, params: QueryParams = []): Promise<number> {
    await this.ready;
    const finalQuery = this.convertPlaceholders(query);
    const startedAt = Date.now();

    try {
      let rowCount = 0;
      if (this.client === 'postgres') {
        const result = await this.postgres!.query(finalQuery, params);
        rowCount = result.rowCount ?? 0;
      } else {
        const stmt = this.sqlite!.prepare(finalQuery);
        const info = stmt.run(...params);
        rowCount = info.changes ?? 0;
        await this.runShadowQuery('run', query, params, rowCount);
      }

      this.recordQuery({
        source,
        text: finalQuery,
        params,
        durationMs: Date.now() - startedAt,
        rowCount,
        occurredAt: new Date().toISOString(),
      });
      return rowCount;
    } catch (error) {
      const duration = Date.now() - startedAt;
      this.lastQuery = {
        source,
        text: finalQuery,
        params,
        durationMs: duration,
        errorCode: this.extractErrorCode(error),
        occurredAt: new Date().toISOString(),
      };
      logDbError(source, error, { query: finalQuery, params, durationMs: duration }, this.client);
      logger.error('[DatabaseService] Execute failed', {
        source,
        query: finalQuery,
        params,
        durationMs: duration,
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
      });
      throw error;
    }
  }

  // --- Low-level public helpers ------------------------------------------------

  async fetch<T = unknown>(
    source: string,
    query: string,
    params: QueryParams = [],
    mapper?: (row: SqlRow) => T
  ): Promise<T[]> {
    return this.queryAll(source, query, params, mapper);
  }

  async fetchOne<T = unknown>(
    source: string,
    query: string,
    params: QueryParams = [],
    mapper?: (row: SqlRow) => T
  ): Promise<T | undefined> {
    return this.queryGet(source, query, params, mapper);
  }

  async run(source: string, query: string, params: QueryParams = []): Promise<number> {
    return this.execute(source, query, params);
  }

  // --- Public API -------------------------------------------------------

  async getAllSyncedContent(): Promise<SyncedContent[]> {
    const rows = await this.queryAll('DatabaseService.getAllSyncedContent', 'SELECT * FROM synced_content ORDER BY created_at DESC, name');
    return rows.map((row) => this.mapSyncedContent(row));
  }

  async getSyncedContentCount(): Promise<number> {
    const row = await this.queryGet<{ count: number }>('DatabaseService.getSyncedContentCount', 'SELECT COUNT(*) as count FROM synced_content');
    return Number(row?.count ?? 0);
  }

  async getSyncedContentPaginated(limit: number, offset: number): Promise<SyncedContent[]> {
    const rows = await this.queryAll(
      'DatabaseService.getSyncedContentPaginated',
      'SELECT * FROM synced_content ORDER BY created_at DESC, name LIMIT ? OFFSET ?',
      [limit, offset]
    );
    return rows.map((row) => this.mapSyncedContent(row));
  }

  async getCustomDrives(): Promise<CustomDrive[]> {
    const rows = await this.queryAll('DatabaseService.getCustomDrives', 'SELECT * FROM custom_drives ORDER BY created_at DESC');
    return rows.map((row) => ({
      id: Number(row.id),
      name: row.name,
      path: row.path,
      type: (row.type || 'custom') as CustomDrive['type'],
      created_at: this.toIsoString(row.created_at) ?? new Date().toISOString(),
    }));
  }

  async getCustomDriveById(id: number): Promise<CustomDrive | null> {
    const row = await this.queryGet('DatabaseService.getCustomDriveById', 'SELECT * FROM custom_drives WHERE id = ?', [id]);
    if (!row) {
      return null;
    }
    return {
      id: Number(row.id),
      name: row.name,
      path: row.path,
      type: (row.type || 'custom') as CustomDrive['type'],
      created_at: this.toIsoString(row.created_at) ?? new Date().toISOString(),
    };
  }

  async createCustomDrive(name: string, drivePath: string, type: CustomDrive['type'] = 'custom'): Promise<CustomDrive> {
    const row = await this.queryGet(
      'DatabaseService.createCustomDrive',
      `INSERT INTO custom_drives (name, path, type) VALUES (?, ?, ?) RETURNING *`,
      [name, drivePath, type]
    );
    if (!row) {
      throw new Error('Failed to create custom drive');
    }
    return {
      id: Number(row.id),
      name: row.name,
      path: row.path,
      type: (row.type || 'custom') as CustomDrive['type'],
      created_at: this.toIsoString(row.created_at) ?? new Date().toISOString(),
    };
  }

  async deleteCustomDrive(id: number): Promise<boolean> {
    const changes = await this.execute('DatabaseService.deleteCustomDrive', 'DELETE FROM custom_drives WHERE id = ?', [id]);
    return changes > 0;
  }

  async getSeriesWithCounts(): Promise<SyncedContent[]> {
    const rows = await this.queryAll(
      'DatabaseService.getSeriesWithCounts',
      `SELECT s.*, COUNT(DISTINCT season.emby1_item_id) as season_count, COUNT(DISTINCT ep.emby1_item_id) as episode_count
       FROM synced_content s
       LEFT JOIN synced_content season ON season.series_id = s.emby1_item_id AND season.type = 'Season'
       LEFT JOIN synced_content ep ON ep.series_id = s.emby1_item_id AND ep.type = 'Episode'
       WHERE s.type = 'Series'
       GROUP BY s.emby1_item_id
       ORDER BY s.name`
    );
    return rows.map((row) => this.mapSyncedContent(row));
  }

  async getSeasonsForSeries(seriesId: string): Promise<SyncedContent[]> {
    const orderExpr = this.metadataIndexExpression('s', 'indexNumber');
    const rows = await this.queryAll(
      'DatabaseService.getSeasonsForSeries',
      `SELECT s.*, COUNT(e.emby1_item_id) as episode_count
       FROM synced_content s
       LEFT JOIN synced_content e ON e.season_id = s.emby1_item_id AND e.type = 'Episode'
       WHERE s.series_id = ? AND s.type = 'Season'
       GROUP BY s.emby1_item_id
       ORDER BY ${orderExpr}`,
      [seriesId]
    );
    return rows.map((row) => this.mapSyncedContent(row));
  }

  async getEpisodesForSeason(seasonId: string): Promise<SyncedContent[]> {
    const orderExpr = this.metadataIndexExpression('synced_content', 'indexNumber');
    const rows = await this.queryAll(
      'DatabaseService.getEpisodesForSeason',
      `SELECT * FROM synced_content WHERE season_id = ? AND type = 'Episode' ORDER BY ${orderExpr}`,
      [seasonId]
    );
    return rows.map((row) => this.mapSyncedContent(row));
  }

  async getMoviesSorted(): Promise<SyncedContent[]> {
    const rows = await this.queryAll(
      'DatabaseService.getMoviesSorted',
      `SELECT * FROM synced_content
       WHERE type = 'Movie'
       ORDER BY CASE WHEN premiere_date IS NOT NULL THEN premiere_date ELSE created_at END DESC, name ASC`
    );
    return rows.map((row) => this.mapSyncedContent(row));
  }

  async toggleSeriesEnabled(seriesId: string, enabled: boolean): Promise<void> {
    const value = this.booleanParam(enabled);
    await this.execute(
      'DatabaseService.toggleSeriesEnabled.series',
      `UPDATE synced_content SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE emby1_item_id = ?`,
      [value, seriesId]
    );
    await this.execute(
      'DatabaseService.toggleSeriesEnabled.children',
      `UPDATE synced_content SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE series_id = ?`,
      [value, seriesId]
    );
  }

  async toggleSeasonEnabled(seasonId: string, enabled: boolean): Promise<void> {
    const value = this.booleanParam(enabled);
    await this.execute(
      'DatabaseService.toggleSeasonEnabled.season',
      `UPDATE synced_content SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE emby1_item_id = ?`,
      [value, seasonId]
    );
    await this.execute(
      'DatabaseService.toggleSeasonEnabled.episodes',
      `UPDATE synced_content SET is_enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE season_id = ?`,
      [value, seasonId]
    );
  }

  async getSyncedContentByEmby1Id(emby1ItemId: string): Promise<SyncedContent | undefined> {
    const row = await this.queryGet('DatabaseService.getSyncedContentByEmby1Id', 'SELECT * FROM synced_content WHERE emby1_item_id = ?', [emby1ItemId]);
    return row ? this.mapSyncedContent(row) : undefined;
  }

  async getSyncedContentByEmby2Id(emby2ItemId: string): Promise<SyncedContent | undefined> {
    const row = await this.queryGet('DatabaseService.getSyncedContentByEmby2Id', 'SELECT * FROM synced_content WHERE emby2_item_id = ?', [emby2ItemId]);
    return row ? this.mapSyncedContent(row) : undefined;
  }

  async getEnabledContent(): Promise<SyncedContent[]> {
    const rows = await this.queryAll('DatabaseService.getEnabledContent', 'SELECT * FROM synced_content WHERE is_enabled = ?', [this.booleanParam(true)]);
    return rows.map((row) => this.mapSyncedContent(row));
  }

  async searchContent(query: string): Promise<SyncedContent[]> {
    const likeQuery = `%${query}%`;
    const metadataExpr = this.metadataTextExpression('synced_content');
    const rows = await this.queryAll(
      'DatabaseService.searchContent',
      `SELECT * FROM synced_content
       WHERE LOWER(name) LIKE LOWER(?)
          OR LOWER(${metadataExpr}) LIKE LOWER(?)
          OR emby1_item_id LIKE ?
       ORDER BY name`,
      [likeQuery, likeQuery, `%${query}%`]
    );
    return rows.map((row) => this.mapSyncedContent(row));
  }

  async upsertSyncedContent(content: Partial<SyncedContent> & { emby1_item_id: string }): Promise<void> {
    const existing = await this.getSyncedContentByEmby1Id(content.emby1_item_id);
    if (existing) {
      const fields: string[] = [];
      const values: unknown[] = [];
      const push = (column: string, value: unknown) => {
        fields.push(`${column} = ?`);
        values.push(value);
      };

      if (content.name !== undefined) push('name', content.name);
      if (content.type !== undefined) push('type', content.type);
      if (content.library_id !== undefined) push('library_id', content.library_id);
      if (content.parent_id !== undefined) push('parent_id', content.parent_id);
      if (content.series_id !== undefined) push('series_id', content.series_id);
      if (content.season_id !== undefined) push('season_id', content.season_id);
      if (content.path !== undefined) push('path', content.path);
      if (content.metadata !== undefined) push('metadata', this.encodeMetadata(content.metadata));
      if (content.is_synced !== undefined) push('is_synced', this.booleanParam(content.is_synced));
      if (content.is_enabled !== undefined) push('is_enabled', this.booleanParam(content.is_enabled));
      if (content.emby2_item_id !== undefined) push('emby2_item_id', content.emby2_item_id);
      if (content.last_synced !== undefined) push('last_synced', content.last_synced);
      if (content.premiere_date !== undefined) push('premiere_date', content.premiere_date);

      push('updated_at', new Date().toISOString());
      values.push(content.emby1_item_id);

      await this.execute(
        'DatabaseService.upsertSyncedContent.update',
        `UPDATE synced_content SET ${fields.join(', ')} WHERE emby1_item_id = ?`,
        values
      );
    } else {
      const id = content.id || `sync_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      await this.execute(
        'DatabaseService.upsertSyncedContent.insert',
        `INSERT INTO synced_content (
          id, emby1_item_id, emby2_item_id, name, type, library_id, parent_id,
          series_id, season_id, path, metadata, is_synced, is_enabled, last_synced, premiere_date
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          content.emby1_item_id,
          content.emby2_item_id || null,
          content.name!,
          content.type!,
          content.library_id || null,
          content.parent_id || null,
          content.series_id || null,
          content.season_id || null,
          content.path || null,
          this.encodeMetadata(content.metadata) || this.encodeMetadata('{}'),
          this.booleanParam(Boolean(content.is_synced)),
          content.is_enabled !== undefined ? this.booleanParam(content.is_enabled) : this.booleanParam(true),
          content.last_synced || null,
          content.premiere_date || null,
        ]
      );
    }
  }

  async updateContentSyncStatus(emby1ItemId: string, isSynced: boolean, emby2ItemId?: string): Promise<void> {
    await this.execute(
      'DatabaseService.updateContentSyncStatus',
      `UPDATE synced_content
       SET is_synced = ?,
           emby2_item_id = COALESCE(?, emby2_item_id),
           last_synced = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE last_synced END,
           updated_at = CURRENT_TIMESTAMP
       WHERE emby1_item_id = ?`,
      [this.booleanParam(isSynced), emby2ItemId || null, this.booleanParam(isSynced), emby1ItemId]
    );
  }

  async toggleContentEnabled(id: string): Promise<void> {
    const toggleExpr = this.client === 'postgres'
      ? 'CASE WHEN is_enabled THEN FALSE ELSE TRUE END'
      : 'CASE WHEN is_enabled = 1 THEN 0 ELSE 1 END';
    await this.execute(
      'DatabaseService.toggleContentEnabled',
      `UPDATE synced_content SET is_enabled = ${toggleExpr}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [id]
    );
  }

  async deleteContent(id: string): Promise<void> {
    await this.execute('DatabaseService.deleteContent', 'DELETE FROM synced_content WHERE id = ?', [id]);
  }

  async createSyncJob(): Promise<string> {
    const id = `job_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    await this.execute(
      'DatabaseService.createSyncJob',
      `INSERT INTO sync_jobs (id, status, started_at) VALUES (?, 'running', CURRENT_TIMESTAMP)`,
      [id]
    );
    return id;
  }

  async updateSyncJob(id: string, updates: Partial<SyncJob>): Promise<void> {
    const fields: string[] = [];
    const values: unknown[] = [];
    if (updates.status !== undefined) { fields.push('status = ?'); values.push(updates.status); }
    if (updates.items_processed !== undefined) { fields.push('items_processed = ?'); values.push(updates.items_processed); }
    if (updates.items_total !== undefined) { fields.push('items_total = ?'); values.push(updates.items_total); }
    if (updates.error_message !== undefined) { fields.push('error_message = ?'); values.push(updates.error_message); }
    if (updates.completed_at !== undefined) { fields.push('completed_at = ?'); values.push(updates.completed_at); }
    if (updates.started_at !== undefined) { fields.push('started_at = ?'); values.push(updates.started_at); }
    if (fields.length === 0) {
      return;
    }
    values.push(id);
    await this.execute(
      'DatabaseService.updateSyncJob',
      `UPDATE sync_jobs SET ${fields.join(', ')} WHERE id = ?`,
      values
    );
  }

  async getLatestSyncJob(): Promise<SyncJob | undefined> {
    const row = await this.queryGet('DatabaseService.getLatestSyncJob', 'SELECT * FROM sync_jobs ORDER BY created_at DESC LIMIT 1');
    return row ? this.mapSyncJob(row) : undefined;
  }

  async getSyncJobs(limit = 50): Promise<SyncJob[]> {
    const rows = await this.queryAll('DatabaseService.getSyncJobs', 'SELECT * FROM sync_jobs ORDER BY created_at DESC LIMIT ?', [limit]);
    return rows.map((row) => this.mapSyncJob(row));
  }

  async getAdminUser(username: string): Promise<AdminUser | undefined> {
    const row = await this.queryGet('DatabaseService.getAdminUser', 'SELECT * FROM admin_users WHERE username = ?', [username]);
    return row ? this.mapAdminUser(row) : undefined;
  }

  async createAdminUser(username: string, passwordHash: string): Promise<void> {
    const id = `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    await this.execute(
      'DatabaseService.createAdminUser',
      `INSERT INTO admin_users (id, username, password_hash) VALUES (?, ?, ?)`,
      [id, username, passwordHash]
    );
  }

  async updateAdminLastLogin(username: string): Promise<void> {
    await this.execute(
      'DatabaseService.updateAdminLastLogin',
      `UPDATE admin_users SET last_login = CURRENT_TIMESTAMP WHERE username = ?`,
      [username]
    );
  }

  async getSetting(key: string): Promise<string | undefined> {
    const row = await this.queryGet<{ value: string }>('DatabaseService.getSetting', 'SELECT value FROM sync_settings WHERE key = ?', [key]);
    return row?.value ?? undefined;
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.execute(
      'DatabaseService.setSetting',
      `INSERT INTO sync_settings (key, value)
       VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = ?, updated_at = CURRENT_TIMESTAMP`,
      [key, value, value]
    );
  }

  async getMovieLibraries(): Promise<MovieLibraryRecord[]> {
    const rows = await this.queryAll(
      'DatabaseService.getMovieLibraries',
      'SELECT * FROM movie_libraries ORDER BY library_name'
    );
    return rows.map((row) => ({
      id: this.getNumber(row, 'id') ?? 0,
      library_id: this.getString(row, 'library_id') ?? '',
      library_name: this.getString(row, 'library_name') ?? '',
      is_selected: this.toBoolean(row.is_selected),
      created_at: this.toIsoString(row.created_at) ?? new Date().toISOString(),
      updated_at: this.toIsoString(row.updated_at) ?? new Date().toISOString(),
    }));
  }

  async getSelectedMovieLibraries(): Promise<MovieLibraryRecord[]> {
    const rows = await this.queryAll(
      'DatabaseService.getSelectedMovieLibraries',
      'SELECT * FROM movie_libraries WHERE is_selected = ? ORDER BY library_name',
      [this.booleanParam(true)]
    );
    return rows.map((row) => ({
      id: this.getNumber(row, 'id') ?? 0,
      library_id: this.getString(row, 'library_id') ?? '',
      library_name: this.getString(row, 'library_name') ?? '',
      is_selected: true,
      created_at: this.toIsoString(row.created_at) ?? new Date().toISOString(),
      updated_at: this.toIsoString(row.updated_at) ?? new Date().toISOString(),
    }));
  }

  async upsertMovieLibrary(libraryId: string, libraryName: string, isSelected = false): Promise<void> {
    const existing = await this.queryGet('DatabaseService.upsertMovieLibrary.get', 'SELECT id FROM movie_libraries WHERE library_id = ?', [libraryId]);
    if (existing) {
      await this.execute(
        'DatabaseService.upsertMovieLibrary.update',
        `UPDATE movie_libraries SET library_name = ?, is_selected = ?, updated_at = CURRENT_TIMESTAMP WHERE library_id = ?`,
        [libraryName, this.booleanParam(isSelected), libraryId]
      );
    } else {
      await this.execute(
        'DatabaseService.upsertMovieLibrary.insert',
        `INSERT INTO movie_libraries (library_id, library_name, is_selected) VALUES (?, ?, ?)`,
        [libraryId, libraryName, this.booleanParam(isSelected)]
      );
    }
  }

  async updateMovieLibrarySelection(libraryId: string, isSelected: boolean): Promise<void> {
    await this.execute(
      'DatabaseService.updateMovieLibrarySelection',
      `UPDATE movie_libraries SET is_selected = ?, updated_at = CURRENT_TIMESTAMP WHERE library_id = ?`,
      [this.booleanParam(isSelected), libraryId]
    );
  }

  async upsertLibraryDriveMapping(mapping: LibraryDriveMappingInput): Promise<LibraryDriveMappingRecord> {
    const destinationPath = mapping.destinationPath ?? null;
    const priority = mapping.priority ?? 0;
    const isActive = mapping.isActive ?? true;

    const row = await this.queryGet(
      'DatabaseService.upsertLibraryDriveMapping',
      `INSERT INTO library_drive_mappings (
         library_id, library_name, library_type,
         drive_path, drive_name, destination_path,
         priority, is_active
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(library_id, drive_path) DO UPDATE SET
         library_name = excluded.library_name,
         library_type = excluded.library_type,
         drive_name = excluded.drive_name,
         destination_path = excluded.destination_path,
         priority = excluded.priority,
         is_active = excluded.is_active,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        mapping.libraryId,
        mapping.libraryName,
        mapping.libraryType,
        mapping.drivePath,
        mapping.driveName ?? null,
        destinationPath,
        priority,
        this.booleanParam(isActive),
      ],
      (row) => this.mapLibraryDriveMapping(row)
    );

    if (!row) {
      throw new Error('Failed to upsert library drive mapping');
    }

    return row;
  }

  async getLibraryDriveMappings(options: {
    libraryId?: string;
    activeOnly?: boolean;
    contentType?: string;
    limit?: number;
  } = {}): Promise<LibraryDriveMappingRecord[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (options.libraryId) {
      conditions.push('library_id = ?');
      params.push(options.libraryId);
    }

    if (options.contentType) {
      conditions.push('LOWER(library_type) = LOWER(?)');
      params.push(options.contentType);
    }

    if (options.activeOnly) {
      conditions.push('is_active = ?');
      params.push(this.booleanParam(true));
    }

    let query = 'SELECT * FROM library_drive_mappings';
    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' AND ');
    }

    query += ' ORDER BY priority, library_name';

    if (options.limit && options.limit > 0) {
      query += ' LIMIT ?';
      params.push(options.limit);
    }

    const rows = await this.queryAll('DatabaseService.getLibraryDriveMappings', query, params);
    return rows.map((row) => this.mapLibraryDriveMapping(row));
  }

  async getLibraryDriveMappingById(id: number): Promise<LibraryDriveMappingRecord | undefined> {
    return this.queryGet(
      'DatabaseService.getLibraryDriveMappingById',
      'SELECT * FROM library_drive_mappings WHERE id = ?',
      [id],
      (row) => this.mapLibraryDriveMapping(row)
    );
  }

  async deleteLibraryDriveMapping(id: number): Promise<boolean> {
    const changes = await this.execute('DatabaseService.deleteLibraryDriveMapping', 'DELETE FROM library_drive_mappings WHERE id = ?', [id]);
    return changes > 0;
  }

  async deactivateLibraryDriveMappingsForDrive(drivePath: string): Promise<number> {
    return this.execute(
      'DatabaseService.deactivateLibraryDriveMappingsForDrive',
      `UPDATE library_drive_mappings
       SET is_active = 0, updated_at = CURRENT_TIMESTAMP
       WHERE drive_path = ?`,
      [drivePath]
    );
  }

  async toggleLibraryDriveMapping(id: number): Promise<boolean> {
    const changes = await this.execute(
      'DatabaseService.toggleLibraryDriveMapping',
      `UPDATE library_drive_mappings
       SET is_active = NOT is_active,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [id]
    );
    return changes > 0;
  }

  async cacheLatestMovies(movies: EmbyItem[]): Promise<void> {
    await this.execute('DatabaseService.cacheLatestMovies.clear', 'DELETE FROM latest_movies_cache');

    if (this.client === 'postgres') {
      await this.postgres!.transaction(async (client) => {
        for (const movie of movies) {
          await client.query(
            `INSERT INTO latest_movies_cache (
              emby1_item_id, name, library_id, metadata, premiere_date, date_added
            ) VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (emby1_item_id) DO UPDATE SET
              name = EXCLUDED.name,
              library_id = EXCLUDED.library_id,
              metadata = EXCLUDED.metadata,
              premiere_date = EXCLUDED.premiere_date,
              date_added = EXCLUDED.date_added,
              updated_at = NOW()`,
            [
              movie.Id,
              movie.Name,
              this.resolveLibraryId(movie),
              this.encodeMetadata(JSON.stringify(movie)),
              movie.PremiereDate || null,
              movie.DateCreated || new Date().toISOString(),
            ]
          );
        }
      });
    } else {
      const stmt = this.sqlite!.prepare(`
        INSERT INTO latest_movies_cache (
          emby1_item_id, name, library_id, metadata, premiere_date, date_added
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(emby1_item_id) DO UPDATE SET
          name = excluded.name,
          library_id = excluded.library_id,
          metadata = excluded.metadata,
          premiere_date = excluded.premiere_date,
          date_added = excluded.date_added,
          updated_at = CURRENT_TIMESTAMP`);
      const tx = this.sqlite!.transaction((batch: EmbyItem[]) => {
        for (const movie of batch) {
          stmt.run(
            movie.Id,
            movie.Name,
            this.resolveLibraryId(movie),
            JSON.stringify(movie),
            movie.PremiereDate || null,
            movie.DateCreated || new Date().toISOString()
          );
        }
      });
      tx(movies);
    }
  }

  async getLatestMoviesCache(limit = 100): Promise<LatestMovieCacheRecord[]> {
    const isOnExpr = this.client === 'postgres'
      ? 'CASE WHEN lmc.is_on_emby2 THEN 1 ELSE 0 END'
      : 'CASE WHEN lmc.is_on_emby2 = 1 THEN 1 ELSE 0 END';
    const rows = await this.queryAll(
      'DatabaseService.getLatestMoviesCache',
      `SELECT lmc.*, ${isOnExpr} as is_on_emby2, ml.library_name
       FROM latest_movies_cache lmc
       LEFT JOIN movie_libraries ml ON ml.library_id = lmc.library_id
       ORDER BY lmc.date_added DESC
       LIMIT ?`,
      [limit]
    );
    return rows.map((row) => ({
      id: this.getNumber(row, 'id') ?? 0,
      emby1_item_id: this.getString(row, 'emby1_item_id') ?? '',
      name: this.getString(row, 'name') ?? '',
      library_id: this.getString(row, 'library_id') ?? '',
      metadata: this.decodeMetadata(row.metadata),
      premiere_date: this.toIsoString(row.premiere_date),
      date_added: this.toIsoString(row.date_added),
      is_on_emby2: this.toBoolean(row.is_on_emby2),
      emby2_item_id: this.getString(row, 'emby2_item_id'),
      library_name: this.getString(row, 'library_name'),
      created_at: this.toIsoString(row.created_at),
      updated_at: this.toIsoString(row.updated_at),
    }));
  }

  async updateMovieEmby2Status(emby1ItemId: string, isOnEmby2: boolean, emby2ItemId?: string): Promise<void> {
    await this.execute(
      'DatabaseService.updateMovieEmby2Status',
      `UPDATE latest_movies_cache SET is_on_emby2 = ?, emby2_item_id = ?, updated_at = CURRENT_TIMESTAMP WHERE emby1_item_id = ?`,
      [this.booleanParam(isOnEmby2), emby2ItemId || null, emby1ItemId]
    );
  }

  async searchLatestMovies(query: string): Promise<LatestMovieCacheRecord[]> {
    const likeQuery = `%${query}%`;
    const metadataExpr = this.metadataTextExpression('lmc');
    const isOnExpr = this.client === 'postgres'
      ? 'CASE WHEN lmc.is_on_emby2 THEN 1 ELSE 0 END'
      : 'CASE WHEN lmc.is_on_emby2 = 1 THEN 1 ELSE 0 END';
    const rows = await this.queryAll(
      'DatabaseService.searchLatestMovies',
      `SELECT lmc.*, ${isOnExpr} as is_on_emby2, ml.library_name
       FROM latest_movies_cache lmc
       LEFT JOIN movie_libraries ml ON ml.library_id = lmc.library_id
       WHERE LOWER(lmc.name) LIKE LOWER(?)
          OR LOWER(${metadataExpr}) LIKE LOWER(?)
       ORDER BY lmc.date_added DESC`,
      [likeQuery, likeQuery]
    );
    return rows.map((row) => ({
      id: this.getNumber(row, 'id') ?? 0,
      emby1_item_id: this.getString(row, 'emby1_item_id') ?? '',
      name: this.getString(row, 'name') ?? '',
      library_id: this.getString(row, 'library_id') ?? '',
      metadata: this.decodeMetadata(row.metadata),
      premiere_date: this.toIsoString(row.premiere_date),
      date_added: this.toIsoString(row.date_added),
      is_on_emby2: this.toBoolean(row.is_on_emby2),
      emby2_item_id: this.getString(row, 'emby2_item_id'),
      library_name: this.getString(row, 'library_name'),
      created_at: this.toIsoString(row.created_at),
      updated_at: this.toIsoString(row.updated_at),
    }));
  }

  getDB(): Database.Database {
    logDbAudit('DatabaseService.getDB', undefined, this.client);
    if (!this.sqlite) {
      throw new Error('SQLite database not available when DATABASE_CLIENT=postgres');
    }
    return this.sqlite;
  }
}
