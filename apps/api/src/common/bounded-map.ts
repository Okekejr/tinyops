import { cacheRegistry, type BoundedMapBase } from './cache-registry';

export interface BoundedMapOptions<V> {
  maxSize: number;
  ttlMs: number;
  mode: 'count' | 'bytes';
  name: string;
  evictionRatio?: number;
  estimateBytes?: (value: V) => number;
  onPressureWarning?: (stats: CacheStats) => void;
}

export interface CacheStats {
  name: string;
  entries: number;
  hits: number;
  misses: number;
  evictions: number;
  estimatedBytes: number;
  maxSize: number;
  mode: 'count' | 'bytes';
  hitRate: number;
  fillRatio: number;
  ttlMs: number;
}

interface Entry<V> {
  value: V;
  createdAt: number;
}

export class BoundedMap<K, V> implements BoundedMapBase {
  private readonly map = new Map<K, Entry<V>>();
  private readonly maxSize: number;
  private readonly ttlMs: number;
  private readonly mode: 'count' | 'bytes';
  private readonly name: string;
  private readonly evictionRatio: number;
  private readonly estimateBytes?: (value: V) => number;
  private readonly onPressureWarning?: (stats: CacheStats) => void;

  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private totalBytes = 0;
  private pressureWarningFired = false;

  constructor(options: BoundedMapOptions<V>) {
    this.maxSize = options.maxSize;
    this.ttlMs = options.ttlMs;
    this.mode = options.mode;
    this.name = options.name;
    this.evictionRatio = options.evictionRatio ?? 0.2;
    this.estimateBytes = options.estimateBytes;
    this.onPressureWarning = options.onPressureWarning;

    if (this.mode === 'bytes' && !this.estimateBytes) {
      throw new Error(`BoundedMap "${this.name}": estimateBytes is required for bytes mode`);
    }

    cacheRegistry.register(this.name, this);
  }

  get size(): number {
    return this.map.size;
  }

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }

    if (Date.now() - entry.createdAt > this.ttlMs) {
      this.map.delete(key);
      if (this.mode === 'bytes' && this.estimateBytes) {
        this.totalBytes = Math.max(0, this.totalBytes - this.estimateBytes(entry.value));
      }
      this.misses++;
      return undefined;
    }

    this.hits++;
    return entry.value;
  }

  set(key: K, value: V): void {
    const existing = this.map.get(key);
    if (existing && this.mode === 'bytes' && this.estimateBytes) {
      this.totalBytes -= this.estimateBytes(existing.value);
    }

    if (existing) {
      this.map.delete(key);
    }

    const entry: Entry<V> = { value, createdAt: Date.now() };
    this.map.set(key, entry);

    if (this.mode === 'bytes' && this.estimateBytes) {
      this.totalBytes += this.estimateBytes(value);
    }

    this.checkEviction();
    this.checkPressure();
  }

  has(key: K): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    if (Date.now() - entry.createdAt > this.ttlMs) {
      this.map.delete(key);
      if (this.mode === 'bytes' && this.estimateBytes) {
        this.totalBytes -= this.estimateBytes(entry.value);
      }
      return false;
    }
    return true;
  }

  delete(key: K): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    if (this.mode === 'bytes' && this.estimateBytes) {
      this.totalBytes -= this.estimateBytes(entry.value);
    }
    return this.map.delete(key);
  }

  deleteByPrefix(prefix: string): void {
    for (const key of this.map.keys()) {
      if (String(key).startsWith(prefix)) {
        const entry = this.map.get(key);
        if (entry && this.mode === 'bytes' && this.estimateBytes) {
          this.totalBytes -= this.estimateBytes(entry.value);
        }
        this.map.delete(key);
      }
    }
  }

  keys(): IterableIterator<K> {
    return this.map.keys();
  }

  evictOldest(): void {
    const count = Math.max(1, Math.floor(this.map.size * this.evictionRatio));
    const iterator = this.map.keys();
    for (let i = 0; i < count; i++) {
      const { value: key, done } = iterator.next();
      if (done) break;
      const entry = this.map.get(key);
      if (entry && this.mode === 'bytes' && this.estimateBytes) {
        this.totalBytes -= this.estimateBytes(entry.value);
      }
      this.map.delete(key);
      this.evictions++;
    }
    this.pressureWarningFired = false;
  }

  evictAll(): void {
    const evicted = this.map.size;
    this.map.clear();
    this.totalBytes = 0;
    this.evictions += evicted;
    this.pressureWarningFired = false;
  }

  getStats(): CacheStats {
    const total = this.hits + this.misses;
    const fillRatio =
      this.mode === 'count'
        ? this.map.size / this.maxSize
        : this.totalBytes / this.maxSize;

    return {
      name: this.name,
      entries: this.map.size,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      estimatedBytes: this.mode === 'bytes' ? this.totalBytes : this.map.size * 100,
      maxSize: this.maxSize,
      mode: this.mode,
      hitRate: total === 0 ? 0 : this.hits / total,
      fillRatio: Math.min(1, fillRatio),
      ttlMs: this.ttlMs,
    };
  }

  destroy(): void {
    cacheRegistry.unregister(this.name);
    this.map.clear();
    this.totalBytes = 0;
  }

  private checkEviction(): void {
    if (this.mode === 'count') {
      if (this.map.size > this.maxSize) {
        this.evictOldest();
      }
    } else {
      let guard = 0;
      while (this.totalBytes > this.maxSize && this.map.size > 0 && guard++ < 50) {
        this.evictOldest();
      }
    }
  }

  private checkPressure(): void {
    if (this.pressureWarningFired || !this.onPressureWarning) return;

    const ratio =
      this.mode === 'count'
        ? this.map.size / this.maxSize
        : this.totalBytes / this.maxSize;

    if (ratio >= 0.8) {
      this.pressureWarningFired = true;
      this.onPressureWarning(this.getStats());
    }
  }
}
