import { logger } from './logger';

const WARNING_THRESHOLD = 0.8;

export function checkTimeoutWarning(
  operationName: string,
  elapsedMs: number,
  timeoutMs: number,
  context?: Record<string, unknown>,
): void {
  if (elapsedMs >= timeoutMs * WARNING_THRESHOLD) {
    logger.warn(
      { operationName, elapsedMs, timeoutMs, percentUsed: Math.round((elapsedMs / timeoutMs) * 100), ...context },
      `Operation "${operationName}" used ${Math.round((elapsedMs / timeoutMs) * 100)}% of timeout budget`,
    );
  }
}
