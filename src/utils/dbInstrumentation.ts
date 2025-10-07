import { logger } from './logger';

const DEBUG_FLAG = 'DB_DEBUG_VERBOSE';

type DbClient = 'sqlite' | 'postgres';

interface ExtendedError extends Error {
  code?: string;
  detail?: string;
  hint?: string;
}

function isVerbose(): boolean {
  return process.env[DEBUG_FLAG] === '1';
}

function resolveTag(client: DbClient | undefined, suffix: string): string {
  if (client === 'postgres') {
    return `[PG-${suffix}]`;
  }
  if (client === 'sqlite') {
    return `[DB-${suffix}]`;
  }
  return `[DB-${suffix}]`;
}

export function logDbAudit(
  source: string,
  payload?: Record<string, unknown>,
  client?: DbClient
): void {
  if (!isVerbose()) {
    return;
  }
  logger.debug(resolveTag(client, 'AUDIT'), {
    source,
    ...payload,
  });
}

export function logDbError(
  source: string,
  error: unknown,
  context?: Record<string, unknown>,
  client?: DbClient
): void {
  if (!isVerbose()) {
    return;
  }

  const baseError: ExtendedError | undefined = error instanceof Error ? error : undefined;

  logger.error(resolveTag(client, 'ERROR'), {
    source,
    code: baseError?.code,
    detail: baseError?.detail,
    hint: baseError?.hint,
    message: baseError?.message,
    stack: baseError?.stack,
    ...context,
  });
}

export function logDbQueryMetrics(entry: {
  source: string;
  text: string;
  params?: unknown[];
  durationMs: number;
  rowCount: number;
  client?: DbClient;
}): void {
  if (!isVerbose()) {
    return;
  }
  logger.debug(resolveTag(entry.client, 'QUERY'), entry);
}
