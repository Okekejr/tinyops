import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, renameSync } from "node:fs";
import { join } from "node:path";

const CACHE_DIR = "data/cache";

function ensureCacheDir() {
  if (!existsSync(CACHE_DIR)) {
    mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function getCachePath(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 16);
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
  return JSON.parse(content) as T;
}

export function setCache<T>(key: string, data: T): void {
  ensureCacheDir();
  const path = getCachePath(key);
  const tmpPath = path + ".tmp";
  writeFileSync(tmpPath, JSON.stringify(data), "utf-8");
  renameSync(tmpPath, path);
}
