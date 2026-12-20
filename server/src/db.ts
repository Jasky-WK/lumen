import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import type { AppConfig } from './config.js';
import { ensureDataDirs } from './paths.js';

export type Db = Database.Database;

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));

type MigrationRow = { version: string };

function applyMigrations(db: Db): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);

  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`找不到迁移目录：${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as MigrationRow[]).map(
      (row) => row.version,
    ),
  );

  const newlyApplied: string[] = [];
  for (const file of files) {
    const version = file.split('_')[0] ?? file;
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const run = db.transaction(() => {
      db.exec(sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, name) VALUES (?, ?)',
      ).run(version, file);
    });
    run();
    newlyApplied.push(file);
  }
  return newlyApplied;
}

export function openDatabase(config: AppConfig): Db {
  ensureDataDirs(config);
  const db = new Database(config.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  applyMigrations(db);
  return db;
}

export function listAppliedMigrations(db: Db): string[] {
  return (
    db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as MigrationRow[]
  ).map((row) => row.version);
}
