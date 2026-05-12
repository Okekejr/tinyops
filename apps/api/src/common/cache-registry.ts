import type { CacheStats } from './bounded-map';

export interface BoundedMapBase {
  getStats(): CacheStats;
  evictAll(): void;
  evictOldest(): void;
}

export class CacheRegistry {
  private caches = new Map<string, BoundedMapBase>();

  register(name: string, cache: BoundedMapBase): void {
    this.caches.set(name, cache);
  }

  unregister(name: string): void {
    this.caches.delete(name);
  }

  getAllStats(): CacheStats[] {
    return Array.from(this.caches.values()).map((c) => c.getStats());
  }

  evictAll(): void {
    for (const cache of this.caches.values()) {
      cache.evictAll();
    }
  }

  evictOldestAll(): void {
    for (const cache of this.caches.values()) {
      cache.evictOldest();
    }
  }
}

export const cacheRegistry = new CacheRegistry();
