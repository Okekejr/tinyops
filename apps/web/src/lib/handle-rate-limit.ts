import { toast } from 'sonner';
import { ApiError } from './api-client';

const MAX_RATE_LIMIT_RETRIES = 3;
const retryCounters = new Map<string, number>();

export function handleRateLimit(error: unknown, retryFn: () => void, key = 'default'): boolean {
  if (error instanceof ApiError && (error.code === 'RATE_LIMITED' || error.status === 429)) {
    const count = (retryCounters.get(key) ?? 0) + 1;
    retryCounters.set(key, count);
    if (count > MAX_RATE_LIMIT_RETRIES) {
      retryCounters.delete(key);
      toast.error('Rate limit reached. Try again later.');
      return true;
    }
    const retryMs = typeof error.details?.retryAfterMs === 'number' ? error.details.retryAfterMs : 5000;
    const retrySec = Math.ceil(retryMs / 1000);
    toast(`Rate limit reached. Retrying in ${retrySec}s.`, { duration: retryMs });
    setTimeout(() => { retryFn(); }, retryMs);
    return true;
  }
  retryCounters.delete(key);
  return false;
}

export function resetRateLimitRetry(key = 'default') {
  retryCounters.delete(key);
}
