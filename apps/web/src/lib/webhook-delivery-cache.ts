const CACHE_VERSION = 1;
const CACHE_FRESHNESS_MS = 60_000;
const CACHE_KEY = 'tinyops:webhook-deliveries';

interface DeliveryCache {
  version: number;
  data: Record<string, string | null>;
  timestamp: number;
}

export function getCachedDeliveries(): Record<string, string | null> | null {
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed: DeliveryCache = JSON.parse(raw);
    if (parsed.version !== CACHE_VERSION) return null;
    if (Date.now() - parsed.timestamp > CACHE_FRESHNESS_MS) {
      sessionStorage.removeItem(CACHE_KEY);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

export function setCachedDeliveries(
  data: Record<string, string | null>,
): void {
  try {
    sessionStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ version: CACHE_VERSION, data, timestamp: Date.now() }),
    );
  } catch {
    // intentional: sessionStorage may be unavailable
    void 0;
  }
}
