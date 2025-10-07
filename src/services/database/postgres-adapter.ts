import { Pool, PoolClient, QueryConfig as PgQueryConfig, QueryResult, QueryResultRow } from 'pg';
import { logger } from '../../utils/logger';
import { logDbError, logDbQueryMetrics } from '../../utils/dbInstrumentation';
import type { DbQueryLog } from '../../types/db';

export type QueryConfig = PgQueryConfig<QueryParams>;

type QueryParams = ReadonlyArray<unknown>;

export interface Statement<T extends QueryResultRow = QueryResultRow> {
  run: (...values: QueryParams) => Promise<QueryResult<T>>;
  get: (...values: QueryParams) => Promise<T | undefined>;
  all: (...values: QueryParams) => Promise<T[]>;
}

interface PostgresAdapterOptions {
  sslMode?: string;
}

export interface QueryMetrics {
  text: string;
  params?: unknown[];
  durationMs: number;
  rowCount: number;
  errorCode?: string;
  occurredAt: string;
}

export class PostgresAdapter {
  private pool: Pool;
  private lastQueryMetrics?: QueryMetrics;

  constructor(connectionString: string, options: PostgresAdapterOptions = {}) {
    const sslMode = options.sslMode ?? process.env.PGSSLMODE;
    const ssl = sslMode && sslMode !== 'disable'
      ? { rejectUnauthorized: sslMode === 'verify-full' }
      : undefined;

    this.pool = new Pool({ connectionString, ssl });
  }

  async connect(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('SELECT 1');
      logger.info('[PostgresAdapter] Connection established');
    } finally {
      client.release();
    }
  }

  async query<T extends QueryResultRow = QueryResultRow>(query: string | QueryConfig, values?: QueryParams): Promise<QueryResult<T>> {
    const text = typeof query === 'string' ? query : query.text;
    const params = typeof query === 'string' ? values : query.values;
    const start = Date.now();

    try {
      const result = typeof query === 'string'
        ? await this.pool.query<T>(query, values)
        : await this.pool.query<T>(query);

      const entry: DbQueryLog = {
        source: 'PostgresAdapter.query',
        text,
        params,
        durationMs: Date.now() - start,
        rowCount: result.rowCount ?? 0,
        command: result.command,
      };
      // TODO(phase2): pipe DbQueryLog entries into central metrics collector once adapter swap is complete.
      logDbQueryMetrics({ ...entry, client: 'postgres' as const });
      // TODO(Phase2.3): feed aggregated metrics into the DownloadHealth monitor once Postgres writes are enabled.

      const duration = Date.now() - start;
      this.lastQueryMetrics = {
        text,
        params,
        durationMs: duration,
        rowCount: result.rowCount ?? 0,
        occurredAt: new Date().toISOString(),
      };

      return result;
    } catch (error) {
      const duration = Date.now() - start;
      this.lastQueryMetrics = {
        text,
        params,
        durationMs: duration,
        rowCount: 0,
        errorCode: this.extractErrorCode(error),
        occurredAt: new Date().toISOString(),
      };
      logDbError('PostgresAdapter.query', error, {
        text,
        params,
        durationMs: duration,
      }, 'postgres');
      throw error;
    }
  }

  prepare<T extends QueryResultRow = QueryResultRow>(text: string): Statement<T> {
    return {
      run: async (...values: QueryParams) => this.query<T>(text, values),
      get: async (...values: QueryParams) => {
        const result = await this.query<T>(text, values);
        return result.rows[0];
      },
      all: async (...values: QueryParams) => {
        const result = await this.query<T>(text, values);
        return result.rows;
      },
    };
  }

  async transaction<T>(handler: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await handler(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  getLastQueryMetrics(): QueryMetrics | undefined {
    return this.lastQueryMetrics;
  }
}
