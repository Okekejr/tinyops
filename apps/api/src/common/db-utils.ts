import { logger } from './logger';

export class QueryTimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`Query exceeded ${timeoutMs}ms timeout`);
    this.name = 'QueryTimeoutError';
  }
}

export async function withQueryTimeout<T>(
  timeoutMs: number,
  queryFn: () => Promise<T>,
  fallbackFn?: () => T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new QueryTimeoutError(timeoutMs)), timeoutMs);
  });

  try {
    const result = await Promise.race([queryFn(), timeoutPromise]);
    clearTimeout(timer!);
    return result;
  } catch (err: unknown) {
    clearTimeout(timer!);
    if (err instanceof QueryTimeoutError) {
      logger.warn({ timeoutMs }, 'Query timed out, using fallback');
      if (fallbackFn) return fallbackFn();
    }
    throw err;
  }
}
