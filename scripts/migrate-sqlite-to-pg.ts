import 'dotenv/config';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { PostgresAdapter } from '../src/services/database/postgres-adapter';
import { logger } from '../src/utils/logger';

interface TableCopyPlan {
  name: string;
  columns: string[];
  conflictTarget?: string;
}

const TABLE_PLANS: TableCopyPlan[] = [
  {
    name: 'synced_content',
    columns: [
      'id',
      'emby1_item_id',
      'emby2_item_id',
      'name',
      'type',
      'library_id',
      'parent_id',
      'series_id',
      'season_id',
      'path',
      'metadata',
      'is_synced',
      'is_enabled',
      'last_synced',
      'premiere_date',
      'created_at',
      'updated_at'
    ],
    conflictTarget: 'emby1_item_id'
  },
  {
    name: 'sync_jobs',
    columns: [
      'id',
      'status',
      'started_at',
      'completed_at',
      'items_processed',
      'items_total',
      'error_message',
      'created_at'
    ]
  },
  {
    name: 'admin_users',
    columns: [
      'id',
      'username',
      'password_hash',
      'created_at',
      'last_login'
    ],
    conflictTarget: 'username'
  },
  {
    name: 'sync_settings',
    columns: ['key', 'value', 'updated_at'],
    conflictTarget: 'key'
  },
  {
    name: 'movie_libraries',
    columns: ['id', 'library_id', 'library_name', 'is_selected', 'created_at', 'updated_at'],
    conflictTarget: 'library_id'
  },
  {
    name: 'latest_movies_cache',
    columns: [
      'id',
      'emby1_item_id',
      'name',
      'library_id',
      'metadata',
      'premiere_date',
      'date_added',
      'is_on_emby2',
      'emby2_item_id',
      'created_at',
      'updated_at'
    ],
    conflictTarget: 'emby1_item_id'
  },
  {
    name: 'custom_drives',
    columns: ['id', 'name', 'path', 'type', 'created_at'],
    conflictTarget: 'path'
  }
];

const BATCH_SIZE = 100;

async function main() {
  const sqlitePath = process.env.DATABASE_PATH || './data/embyconnect.db';
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error('DATABASE_URL is required to migrate data');
  }

  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`SQLite database not found at ${path.resolve(sqlitePath)}`);
  }

  const sqlite = new Database(sqlitePath, { readonly: true });
  const adapter = new PostgresAdapter(connectionString);
  await adapter.connect();

  logger.info('[PG-ETL] Starting SQLite -> Postgres migration');

  const logsDir = path.join(process.cwd(), 'logs');
  await fs.promises.mkdir(logsDir, { recursive: true });
  const logFile = path.join(logsDir, 'postgres-migration.log');
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });

  try {
    for (const plan of TABLE_PLANS) {
      const totalRow = sqlite.prepare(`SELECT COUNT(*) AS count FROM ${plan.name}`).get() as { count: number };
      const totalRows = totalRow?.count || 0;
      logger.info('[PG-ETL] Copying table', { table: plan.name, totalRows });
      logStream.write(`\n[${new Date().toISOString()}] TABLE ${plan.name} totalRows=${totalRows}\n`);

      const selectStmt = sqlite.prepare(`SELECT ${plan.columns.join(', ')} FROM ${plan.name}`);
      const rows = selectStmt.all();

      let processed = 0;
      while (processed < rows.length) {
        const batch = rows.slice(processed, processed + BATCH_SIZE);
        const placeholders = batch
          .map(
            (_, rowIndex) => `(${plan.columns.map((__, colIndex) => `$${rowIndex * plan.columns.length + colIndex + 1}`).join(', ')})`
          )
          .join(', ');

        const values: any[] = [];
        for (const row of batch) {
          for (const column of plan.columns) {
            const value = (row as any)[column];
            if (column === 'metadata' && typeof value === 'string') {
              try {
                values.push(JSON.parse(value));
              } catch (error) {
                logger.warn('[PG-ETL] Failed to parse metadata JSON, falling back to string', {
                  table: plan.name,
                  column,
                  valueSnippet: value.slice(0, 128),
                  error: error instanceof Error ? error.message : error,
                });
                values.push(value);
              }
            } else if ((column === 'is_synced' || column === 'is_enabled' || column === 'is_on_emby2') && typeof value === 'number') {
              values.push(Boolean(value));
            } else {
              values.push(value === undefined ? null : value);
            }
          }
        }

        const columns = plan.columns.join(', ');
        const onConflict = plan.conflictTarget
          ? ` ON CONFLICT (${plan.conflictTarget}) DO UPDATE SET ${plan.columns
              .filter((col) => col !== plan.conflictTarget)
              .map((col) => `${col} = EXCLUDED.${col}`)
              .join(', ')}`
          : '';

        const query = `INSERT INTO ${plan.name} (${columns}) VALUES ${placeholders}${onConflict}`;

        const batchStart = Date.now();
        await adapter.transaction(async (client) => {
          await client.query(query, values);
        });
        const duration = Date.now() - batchStart;
        processed += batch.length;

        const message = `[PG-ETL] Copied batch ${processed}/${rows.length} from ${plan.name} in ${duration}ms`;
        logger.info(message);
        logStream.write(`${message}\n`);
      }
    }

    logger.info('[PG-ETL] Migration completed successfully');
    logStream.write(`[${new Date().toISOString()}] Migration completed successfully\n`);
  } catch (error) {
    logger.error('[PG-ETL] Migration failed', {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
    });
    logStream.write(`[${new Date().toISOString()}] Migration failed: ${(error as Error)?.message}\n`);
    throw error;
  } finally {
    sqlite.close();
    await adapter.close();
    logStream.end();
  }
}

main().catch((error) => {
  logger.error('[PG-ETL] Fatal error', {
    error: error instanceof Error ? error.message : error,
    stack: error instanceof Error ? error.stack : undefined,
  });
  process.exitCode = 1;
});
