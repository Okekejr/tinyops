import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { onShutdown } from "./signals.js";

let _db: Database.Database | null = null;

export function getDb(dbPath: string): Database.Database {
  if (_db) return _db;

  const dir = dirname(dbPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  _db = new Database(dbPath);
  _db.pragma("journal_mode = WAL");

  _db.exec(`
    CREATE TABLE IF NOT EXISTS candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      login TEXT UNIQUE NOT NULL,
      name TEXT,
      company TEXT,
      github_url TEXT NOT NULL,
      linkedin_url TEXT,
      twitter_url TEXT,
      score INTEGER NOT NULL,
      top_signal TEXT,
      connection_request TEXT,
      github_message TEXT,
      followup_dm TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      last_touch_at TEXT,
      notes TEXT,
      imported_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_status ON candidates(status);
    CREATE INDEX IF NOT EXISTS idx_last_touch ON candidates(last_touch_at);
    CREATE INDEX IF NOT EXISTS idx_score ON candidates(score DESC);

    CREATE TABLE IF NOT EXISTS touchpoints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL,
      channel TEXT NOT NULL,
      action TEXT NOT NULL,
      note TEXT,
      occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (candidate_id) REFERENCES candidates(id)
    );
  `);

  onShutdown(() => { if (_db) { _db.close(); _db = null; } });
  process.on("exit", () => { if (_db) { _db.close(); _db = null; } });

  return _db;
}
