import { trackQueryStart, trackQueryEnd } from '@tinyops/db';

interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  context?: string;
  logger?: { warn: (...args: unknown[]) => void };
}

const CONNECTION_ERROR_CODES = new Set([
  '53300', // too_many_connections
  '57P03', // cannot_connect_now
  '08006', // connection_failure
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
]);

const POSTGRES_JS_RETRYABLE = ['CONNECT_TIMEOUT', 'CONNECTION_DESTROYED'] as const;

const PRE_CONNECTION_MESSAGES = [
  'connection refused',
  'too many clients',
  'connection terminated unexpectedly',
] as const;

export function isTransientDbError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const code = (error as { code?: string }).code;
  if (code && CONNECTION_ERROR_CODES.has(code)) return true;

  if (code && (POSTGRES_JS_RETRYABLE as readonly string[]).includes(code)) return true;

  const lower = error.message.toLowerCase();
  for (const pattern of PRE_CONNECTION_MESSAGES) {
    if (lower.includes(pattern)) return true;
  }

  return false;
}

export async function withDbRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    maxAttempts = 3,
    baseDelayMs = 500,
    context = 'db-operation',
    logger: log,
  } = options;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      const isTransient = isTransientDbError(error);

      if (attempt === maxAttempts || !isTransient) {
        throw error;
      }

      const delay = Math.min(baseDelayMs * Math.pow(2, attempt - 1), 5000);
      log?.warn(
        { err: error, attempt, maxAttempts, delay, context },
        'Transient DB connection error, retrying',
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new Error('Unreachable');
}

export async function withTrackedDbRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  trackQueryStart();
  try {
    return await withDbRetry(operation, options);
  } finally {
    trackQueryEnd();
  }
}
