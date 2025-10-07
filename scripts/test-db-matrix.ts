import fs from 'fs/promises';
import path from 'path';
import { DatabaseService, type DatabaseClient, type SyncedContent } from '../src/services/database';
import { logger } from '../src/utils/logger';

interface MatrixResult {
  client: DatabaseClient;
  passed: boolean;
  details: string;
}

async function runSqliteCase(): Promise<MatrixResult> {
  const dbPath = path.join(process.cwd(), 'data', 'test-matrix.sqlite');
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  process.env.DATABASE_CLIENT = 'sqlite';
  process.env.DATABASE_PATH = dbPath;

  let db: DatabaseService | undefined;
  try {
    db = await DatabaseService.create(dbPath);
    await exerciseBasicCrud(db, 'sqlite');
    return { client: 'sqlite', passed: true, details: `CRUD checks passed against ${dbPath}` };
  } finally {
    await db?.close();
    await fs.unlink(dbPath).catch(() => undefined);
  }
}

async function runPostgresCase(): Promise<MatrixResult> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    return { client: 'postgres', passed: false, details: 'DATABASE_URL not set – skipping Postgres adapter verification' };
  }

  process.env.DATABASE_CLIENT = 'postgres';

  let db: DatabaseService | undefined;
  try {
    db = await DatabaseService.create();
    await exerciseBasicCrud(db, 'postgres');
    return { client: 'postgres', passed: true, details: `CRUD checks passed against ${databaseUrl}` };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { client: 'postgres', passed: false, details: message };
  } finally {
    await db?.close();
  }
}

async function exerciseBasicCrud(db: DatabaseService, client: DatabaseClient): Promise<void> {
  const uniqueId = `matrix_${client}_${Date.now()}`;
  const record: SyncedContent = {
    id: uniqueId,
    emby1_item_id: uniqueId,
    name: `Matrix Fixture (${client})`,
    type: 'Episode',
    metadata: JSON.stringify({ source: 'matrix-test', client }),
    is_synced: false,
    is_enabled: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  await db.upsertSyncedContent(record);
  const fetched = await db.getSyncedContentByEmby1Id(uniqueId);
  if (!fetched) {
    throw new Error(`Failed to read back matrix record for ${client}`);
  }
  if (fetched.name !== record.name) {
    throw new Error(`Name mismatch for ${client}: expected ${record.name}, got ${fetched.name}`);
  }
  await db.deleteContent(fetched.id);
}

async function main(): Promise<void> {
  const results: MatrixResult[] = [];

  results.push(await runSqliteCase());
  results.push(await runPostgresCase());

  const failed = results.filter((result) => !result.passed);

  for (const result of results) {
    const prefix = result.passed ? 'PASS' : 'SKIP';
    logger.info(`[DB-MATRIX] ${prefix} ${result.client}: ${result.details}`);
  }

  if (failed.length > 0 && failed.every(result => result.client === 'postgres' && result.details.includes('DATABASE_URL not set'))) {
    logger.warn('[DB-MATRIX] Postgres checks skipped – set DATABASE_URL to enable full validation.');
  } else if (failed.length > 0) {
    const messages = failed.map((result) => `${result.client}: ${result.details}`).join('; ');
    throw new Error(`DB matrix validation failed -> ${messages}`);
  }
}

main().catch((error) => {
  logger.error('[DB-MATRIX] Matrix test run failed', error);
  process.exitCode = 1;
});
