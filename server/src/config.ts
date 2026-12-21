import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { z } from 'zod';

const packageRoot = process.env.INIT_CWD ?? process.cwd();

// 本地开发时从仓库根目录读取 .env；容器内环境变量优先。
dotenv.config({
  path: [path.resolve(packageRoot, '.env'), path.resolve(process.cwd(), '.env')],
  quiet: true,
});

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8916),
  DATA_DIR: z.string().min(1).optional(),
  SESSION_SECRET: z.string().optional(),
  TZ: z.string().min(1).default('Asia/Shanghai'),
  APP_URL: z.string().url().default('http://localhost:8916'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  REMINDER_CRON: z.string().min(1).default('*/5 * * * *'),
  OVERDUE_CRON: z.string().min(1).default('0 9 * * *'),
  RENEWAL_CRON: z.string().min(1).default('0 9 * * *'),
  RECYCLE_CRON: z.string().min(1).default('0 4 * * *'),
  BACKUP_CRON: z.string().min(1).default('0 3 * * *'),
  BACKUP_KEEP: z.coerce.number().int().min(1).max(60).default(7),
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1).max(2_147_483_647).default(200 * 1024 * 1024),
  AI_ENDPOINT: z.string().url().optional(),
  AI_MODEL: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  AI_MAX_FILES_PER_JOB: z.coerce.number().int().positive().default(50),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
});

export type AppConfig = {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  host: string;
  port: number;
  dataDir: string;
  filesDir: string;
  thumbsDir: string;
  backupsDir: string;
  dbPath: string;
  webDistDir: string;
  sessionSecret: string;
  tz: string;
  appUrl: string;
  logLevel: string;
  reminderCron: string;
  overdueCron: string;
  renewalCron: string;
  recycleCron: string;
  backupCron: string;
  backupKeep: number;
  maxUploadBytes: number;
  ai: {
    enabled: boolean;
    endpoint?: string;
    model?: string;
    apiKey?: string;
    timeoutMs: number;
    maxFilesPerJob: number;
  };
  vapid: {
    enabled: boolean;
    publicKey?: string;
    privateKey?: string;
    subject?: string;
  };
};

export function loadConfig(): AppConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`环境变量配置无效：${issues}`);
  }
  const env = parsed.data;
  const isProduction = env.NODE_ENV === 'production';

  let sessionSecret = env.SESSION_SECRET?.trim() ?? '';
  if (!sessionSecret) {
    if (isProduction) {
      throw new Error(
        '缺少必填环境变量 SESSION_SECRET（至少 32 个字符）。请在 .env 或 compose 环境中设置。',
      );
    }
    sessionSecret = crypto.randomBytes(32).toString('hex');
    console.warn('[config] SESSION_SECRET 未设置，开发环境已生成临时密钥（重启后失效）。');
  } else if (isProduction && sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET 至少需要 32 个字符。');
  }

  const dataDir = path.resolve(env.DATA_DIR ?? path.join(packageRoot, 'data'));
  const webDistDir = path.resolve(packageRoot, 'web', 'dist');

  return {
    nodeEnv: env.NODE_ENV,
    isProduction,
    host: env.HOST,
    port: env.PORT,
    dataDir,
    filesDir: path.join(dataDir, 'files'),
    thumbsDir: path.join(dataDir, 'thumbs'),
    backupsDir: path.join(dataDir, 'backups'),
    dbPath: path.join(dataDir, 'lumen.db'),
    webDistDir,
    sessionSecret,
    tz: env.TZ,
    appUrl: env.APP_URL,
    logLevel: env.LOG_LEVEL,
    reminderCron: env.REMINDER_CRON,
    overdueCron: env.OVERDUE_CRON,
    renewalCron: env.RENEWAL_CRON,
    recycleCron: env.RECYCLE_CRON,
    backupCron: env.BACKUP_CRON,
    backupKeep: env.BACKUP_KEEP,
    maxUploadBytes: env.MAX_UPLOAD_BYTES,
    ai: {
      enabled: Boolean(env.AI_ENDPOINT && env.AI_API_KEY),
      endpoint: env.AI_ENDPOINT,
      model: env.AI_MODEL,
      apiKey: env.AI_API_KEY,
      timeoutMs: env.AI_TIMEOUT_MS,
      maxFilesPerJob: env.AI_MAX_FILES_PER_JOB,
    },
    vapid: {
      enabled: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY),
      publicKey: env.VAPID_PUBLIC_KEY,
      privateKey: env.VAPID_PRIVATE_KEY,
      subject: env.VAPID_SUBJECT,
    },
  };
}
