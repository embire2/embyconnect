import 'dotenv/config';
import { logger } from '../src/utils/logger';
import { PostgresAdapter } from '../src/services/database/postgres-adapter';
import { runCoreMigrations } from '../src/services/database/postgres-migrations';

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to run migrations');
  }

  const adapter = new PostgresAdapter(connectionString);
  const startedAt = new Date();
  const migrationJobId = `migration_${startedAt.getTime()}`;

  logger.info(`[PG-MIGRATION] Starting runCoreMigrations`, {
    jobId: migrationJobId,
    startedAt: startedAt.toISOString(),
  });

  await adapter.connect();

  await adapter.query(
    `INSERT INTO sync_jobs (id, status, started_at, items_processed, items_total, error_message)
     VALUES ($1, 'migration', $2, 0, 0, NULL)
     ON CONFLICT (id) DO UPDATE SET status = 'migration', started_at = EXCLUDED.started_at, error_message = NULL`,
    [migrationJobId, startedAt.toISOString()]
  );

  try {
    await runCoreMigrations(adapter);

    const completedAt = new Date();
    await adapter.query(
      `UPDATE sync_jobs SET completed_at = $2, error_message = NULL WHERE id = $1`,
      [migrationJobId, completedAt.toISOString()]
    );

    logger.info(`[PG-MIGRATION] Completed runCoreMigrations`, {
      jobId: migrationJobId,
      completedAt: completedAt.toISOString(),
    });
  } catch (error) {
    const failedAt = new Date();
    await adapter.query(
      `UPDATE sync_jobs SET status = 'failed', completed_at = $2, error_message = $3 WHERE id = $1`,
      [
        migrationJobId,
        failedAt.toISOString(),
        error instanceof Error ? error.message : String(error),
      ]
    );

    throw error;
  } finally {
    await adapter.close();
  }
}

main().catch((error) => {
  logger.error('[PG-MIGRATION] Failed to run migrations', {
    error: error instanceof Error ? error.message : error,
    stack: error instanceof Error ? error.stack : undefined,
  });

  process.exitCode = 1;
});
