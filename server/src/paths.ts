import fs from 'node:fs';
import type { AppConfig } from './config.js';

export function ensureDataDirs(config: AppConfig): void {
  for (const dir of [config.dataDir, config.filesDir, config.thumbsDir, config.backupsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function isWritable(dir: string): boolean {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
