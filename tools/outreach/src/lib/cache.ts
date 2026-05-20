import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, renameSync } from "node:fs";
import { join } from "node:path";

const CACHE_DIR = "data/cache";

interface CacheEntry<T> {
  key: string;
  data: T;
}

function ensureCacheDir() {
  if (!existsSync(CACHE_DIR)) {
    mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function getCachePath(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex");
  return join(CACHE_DIR, `${hash}.json`);
}

export function getCached<T>(key: string, ttlDays: number): T | null {
  ensureCacheDir();
  const path = getCachePath(key);
  if (!existsSync(path)) return null;

  const stat = statSync(path);
  const ageMs = Date.now() - stat.mtimeMs;
  const ttlMs = ttlDays * 24 * 60 * 60 * 1000;

  if (ageMs > ttlMs) return null;

  const content = readFileSync(path, "utf-8");
  const parsed = JSON.parse(content);

  // New format: has `key` and `data` fields
  if (parsed && typeof parsed === "object" && "key" in parsed && "data" in parsed) {
    const entry = parsed as CacheEntry<T>;
    if (entry.key !== key) return null;
    return entry.data;
  }

  // Legacy format: bare data without key verification
  return parsed as T;
}

export function setCache<T>(key: string, data: T): void {
  ensureCacheDir();
  const path = getCachePath(key);
  const tmpPath = path + ".tmp";
  const entry: CacheEntry<T> = { key, data };
  writeFileSync(tmpPath, JSON.stringify(entry), "utf-8");
  renameSync(tmpPath, path);
}
