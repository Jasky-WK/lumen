import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';

const BACKUP_NAME_PATTERN = /^lumen-\d{4}-\d{2}-\d{2}(?:-\d{6})?\.db$/;

function localParts(date: Date, timeZone: string): {
  date: string;
  time: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '00';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}${get('minute')}${get('second')}`,
  };
}

export function rotateBackups(backupsDir: string, keep: number): string[] {
  const files = fs
    .readdirSync(backupsDir)
    .filter((file) => BACKUP_NAME_PATTERN.test(file))
    .sort()
    .reverse();
  const removed: string[] = [];
  for (const file of files.slice(Math.max(0, keep))) {
    fs.rmSync(path.join(backupsDir, file), { force: true });
    removed.push(file);
  }
  return removed;
}

export type BackupResult = {
  file: string;
  sizeBytes: number;
  createdAt: string;
};

export async function backupDatabase(
  db: Db,
  config: AppConfig,
  options: { immediate?: boolean } = {},
): Promise<BackupResult> {
  fs.mkdirSync(config.backupsDir, { recursive: true });
  const now = new Date();
  const { date, time } = localParts(now, config.tz);
  const fileName = options.immediate
    ? `lumen-${date}-${time}.db`
    : `lumen-${date}.db`;
  const destination = path.join(config.backupsDir, fileName);
  const temp = `${destination}.tmp`;

  await db.backup(temp);
  fs.renameSync(temp, destination);
  rotateBackups(config.backupsDir, config.backupKeep);

  return {
    file: fileName,
    sizeBytes: fs.statSync(destination).size,
    createdAt: now.toISOString(),
  };
}
