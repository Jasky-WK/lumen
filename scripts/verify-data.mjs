#!/usr/bin/env node
// 校验 DATA_DIR 中 SQLite 记录与 /data/files、/data/thumbs 实体文件是否一致。
// 用法：node scripts/verify-data.mjs [--data-dir ./data] [--clean-orphans]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server', 'package.json'));
const Database = require('better-sqlite3');

const args = process.argv.slice(2);
let dataDir = path.resolve(root, 'data');
let cleanOrphans = false;
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === '--data-dir' && args[index + 1]) {
    dataDir = path.resolve(args[index + 1]);
    index += 1;
  } else if (arg.startsWith('--data-dir=')) {
    dataDir = path.resolve(arg.slice('--data-dir='.length));
  } else if (arg === '--clean-orphans') {
    cleanOrphans = true;
  } else if (!arg.startsWith('--')) {
    dataDir = path.resolve(arg);
  }
}

const dbPath = path.join(dataDir, 'lumen.db');
const filesDir = path.join(dataDir, 'files');
const thumbsDir = path.join(dataDir, 'thumbs');

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
  } catch (error) {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  }
}

function removeSafe(dir, name) {
  if (!name || name !== path.basename(name) || name === '.' || name === '..') return false;
  const resolved = path.resolve(dir, name);
  const rootResolved = path.resolve(dir);
  if (!resolved.startsWith(rootResolved + path.sep)) return false;
  fs.rmSync(resolved, { force: true });
  return true;
}

const report = {
  ok: false,
  dataDir,
  dbExists: fs.existsSync(dbPath),
  integrity: null,
  migrations: [],
  counts: { tasks: 0, subscriptions: 0, files: 0, folders: 0 },
  physical: { files: 0, thumbs: 0 },
  missingFiles: [],
  orphanFiles: [],
  missingThumbs: [],
  orphanThumbs: [],
  cleaned: { files: [], thumbs: [] },
  errors: [],
};

try {
  if (!report.dbExists) throw new Error(`找不到数据库文件：${dbPath}`);
  if (!fs.existsSync(filesDir) || !fs.statSync(filesDir).isDirectory()) {
    throw new Error(`找不到文件目录：${filesDir}`);
  }
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const integrityRows = db.prepare('PRAGMA integrity_check').all();
    report.integrity = integrityRows.map((row) => Object.values(row)[0]).join('; ');
    if (report.integrity !== 'ok') report.errors.push(`数据库完整性检查失败：${report.integrity}`);

    try {
      report.migrations = db
        .prepare('SELECT version FROM schema_migrations ORDER BY version')
        .all()
        .map((row) => row.version);
    } catch {
      report.errors.push('缺少 schema_migrations 表');
    }

    const countOf = (table) => {
      try {
        return db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count;
      } catch {
        return 0;
      }
    };
    report.counts = {
      tasks: countOf('tasks'),
      subscriptions: countOf('subscriptions'),
      files: countOf('files'),
      folders: countOf('folders'),
    };

    const rows = db.prepare('SELECT id, stored_name, thumb_path FROM files').all();
    const expectedFiles = new Map(rows.map((row) => [row.stored_name, row.id]));
    const expectedThumbs = new Map(
      rows
        .filter((row) => row.thumb_path)
        .map((row) => [path.basename(row.thumb_path), row.id]),
    );
    const actualFiles = listDir(filesDir);
    const actualThumbs = listDir(thumbsDir);
    report.physical = { files: actualFiles.length, thumbs: actualThumbs.length };

    for (const row of rows) {
      const filePath = path.join(filesDir, row.stored_name);
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        report.missingFiles.push({ id: row.id, storedName: row.stored_name });
      }
      if (row.thumb_path) {
        const thumbName = path.basename(row.thumb_path);
        const thumbPath = path.join(thumbsDir, thumbName);
        if (!fs.existsSync(thumbPath) || !fs.statSync(thumbPath).isFile()) {
          report.missingThumbs.push({ id: row.id, thumb: thumbName });
        }
      }
    }
    report.orphanFiles = actualFiles.filter((name) => !expectedFiles.has(name));
    report.orphanThumbs = actualThumbs.filter((name) => !expectedThumbs.has(name));

    if (cleanOrphans) {
      for (const name of report.orphanFiles) {
        if (removeSafe(filesDir, name)) report.cleaned.files.push(name);
      }
      for (const name of report.orphanThumbs) {
        if (removeSafe(thumbsDir, name)) report.cleaned.thumbs.push(name);
      }
      report.orphanFiles = listDir(filesDir).filter((name) => !expectedFiles.has(name));
      report.orphanThumbs = listDir(thumbsDir).filter((name) => !expectedThumbs.has(name));
    }

    if (report.missingFiles.length > 0) report.errors.push(`缺少 ${report.missingFiles.length} 个实体文件`);
    if (report.missingThumbs.length > 0) report.errors.push(`缺少 ${report.missingThumbs.length} 个缩略图`);
    if (report.orphanFiles.length > 0) report.errors.push(`${report.orphanFiles.length} 个孤儿文件未清理`);
    if (report.orphanThumbs.length > 0) report.errors.push(`${report.orphanThumbs.length} 个孤儿缩略图未清理`);
  } finally {
    db.close();
  }
  report.ok = report.errors.length === 0;
} catch (error) {
  report.errors.push(error instanceof Error ? error.message : String(error));
  report.ok = false;
}

console.log(JSON.stringify(report, null, 2));
if (!report.ok) process.exitCode = 1;
