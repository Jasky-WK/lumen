import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { listAppliedMigrations } from './db.js';
import { currentUserId, nowIso, parseBody, sendError } from './http.js';
import { APP_VERSION } from './version.js';

export type ThemeSetting = 'light' | 'dark' | 'system';
export type SensitivitySetting = 'normal' | 'private';

export type SettingsDto = {
  profile: { username: string; displayName: string };
  appearance: { theme: ThemeSetting };
  reminders: {
    inAppEnabled: boolean;
    defaultTime: string;
    defaultOffsetMinutes: number;
    subscriptionDefaultDays: number;
  };
  privacy: { defaultSensitivity: SensitivitySetting };
  files: { maxUploadBytes: number; thumbnailsEnabled: boolean };
  system: {
    version: string;
    timezone: string;
    appUrl: string;
    nodeVersion: string;
    platform: string;
    migrations: string[];
    backup: { cron: string; keep: number };
    uploadHardLimitBytes: number;
  };
};

const DEFAULT_THEME: ThemeSetting = 'system';
const DEFAULT_REMINDER_TIME = '09:00';
const DEFAULT_REMINDER_OFFSET_MINUTES = 15;
const DEFAULT_SUBSCRIPTION_REMIND_DAYS = 5;
const DEFAULT_SENSITIVITY: SensitivitySetting = 'normal';
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const THEME_VALUES = ['light', 'dark', 'system'] as const;

function readSettingRaw(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

function parseJsonValue(raw: string | null): unknown {
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

export function getBooleanSetting(db: Db, key: string, fallback: boolean): boolean {
  const value = parseJsonValue(readSettingRaw(db, key));
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

export function getNumberSetting(
  db: Db,
  key: string,
  fallback: number,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
): number {
  const raw = readSettingRaw(db, key);
  if (raw === null) return fallback;
  const value = parseJsonValue(raw);
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) return fallback;
  return numeric;
}

export function getStringSetting<T extends string>(
  db: Db,
  key: string,
  fallback: T,
  isValid: (value: string) => value is T,
): T {
  const raw = readSettingRaw(db, key);
  if (raw === null) return fallback;
  const value = parseJsonValue(raw);
  if (typeof value === 'string' && isValid(value)) return value;
  if (typeof raw === 'string' && isValid(raw)) return raw;
  return fallback;
}

function isTheme(value: string): value is ThemeSetting {
  return (THEME_VALUES as readonly string[]).includes(value);
}

function isSensitivity(value: string): value is SensitivitySetting {
  return value === 'normal' || value === 'private';
}

function writeSetting(db: Db, key: string, value: unknown, now: string): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), now);
}

export function isInAppRemindersEnabled(db: Db): boolean {
  return getBooleanSetting(db, 'reminder_in_app_enabled', true);
}

export function getDefaultSensitivity(db: Db): SensitivitySetting {
  return getStringSetting(db, 'sensitivity_default', DEFAULT_SENSITIVITY, isSensitivity);
}

export function getSubscriptionDefaultRemindDays(db: Db): number {
  return getNumberSetting(
    db,
    'subscription_default_remind_days',
    DEFAULT_SUBSCRIPTION_REMIND_DAYS,
    0,
    365,
  );
}

export function isFileThumbnailsEnabled(db: Db): boolean {
  return getBooleanSetting(db, 'file_thumbnails_enabled', true);
}

export function getEffectiveMaxUploadBytes(db: Db, config: AppConfig): number {
  const saved = getNumberSetting(
    db,
    'file_max_upload_bytes',
    config.maxUploadBytes,
    1,
    config.maxUploadBytes,
  );
  return Math.min(saved, config.maxUploadBytes);
}

function getProfile(db: Db, userId: string): { username: string; displayName: string } {
  const row = db
    .prepare('SELECT username, display_name FROM users WHERE id = ?')
    .get(userId) as { username: string; display_name: string } | undefined;
  return {
    username: row?.username ?? '',
    displayName: row?.display_name ?? '',
  };
}

export function readSettingsDto(db: Db, config: AppConfig, userId: string): SettingsDto {
  return {
    profile: getProfile(db, userId),
    appearance: {
      theme: getStringSetting(db, 'theme', DEFAULT_THEME, isTheme),
    },
    reminders: {
      inAppEnabled: isInAppRemindersEnabled(db),
      defaultTime: getStringSetting(db, 'reminder_default_time', DEFAULT_REMINDER_TIME, (value): value is string =>
        TIME_RE.test(value),
      ),
      defaultOffsetMinutes: getNumberSetting(
        db,
        'reminder_default_offset_minutes',
        DEFAULT_REMINDER_OFFSET_MINUTES,
        0,
        10080,
      ),
      subscriptionDefaultDays: getSubscriptionDefaultRemindDays(db),
    },
    privacy: {
      defaultSensitivity: getDefaultSensitivity(db),
    },
    files: {
      maxUploadBytes: getEffectiveMaxUploadBytes(db, config),
      thumbnailsEnabled: isFileThumbnailsEnabled(db),
    },
    system: {
      version: APP_VERSION,
      timezone: config.tz,
      appUrl: config.appUrl,
      nodeVersion: process.version,
      platform: process.platform,
      migrations: listAppliedMigrations(db),
      backup: { cron: config.backupCron, keep: config.backupKeep },
      uploadHardLimitBytes: config.maxUploadBytes,
    },
  };
}

const UpdateSettingsBody = z.object({
  profile: z
    .object({
      displayName: z.string().trim().min(1, '显示名不能为空').max(80, '显示名过长').optional(),
    })
    .optional(),
  appearance: z
    .object({
      theme: z.enum(THEME_VALUES, '主题仅支持 light / dark / system').optional(),
    })
    .optional(),
  reminders: z
    .object({
      inAppEnabled: z.boolean().optional(),
      defaultTime: z.string().regex(TIME_RE, '默认提醒时刻格式应为 HH:MM').optional(),
      defaultOffsetMinutes: z
        .number()
        .int('偏移分钟必须为整数')
        .min(0, '偏移分钟不能为负数')
        .max(10080, '偏移分钟过大')
        .optional(),
      subscriptionDefaultDays: z
        .number()
        .int('默认提醒天数必须为整数')
        .min(0, '默认提醒天数不能为负数')
        .max(365, '默认提醒天数过大')
        .optional(),
    })
    .optional(),
  privacy: z
    .object({
      defaultSensitivity: z.enum(['normal', 'private'], '隐私默认级别无效').optional(),
    })
    .optional(),
  files: z
    .object({
      maxUploadBytes: z
        .number()
        .int('文件上限必须为整数')
        .min(1, '文件上限过小')
        .optional(),
      thumbnailsEnabled: z.boolean().optional(),
    })
    .optional(),
});

function hasAnyUpdate(body: z.infer<typeof UpdateSettingsBody>): boolean {
  const sections = [body.profile, body.appearance, body.reminders, body.privacy, body.files];
  return sections.some((section) => section && Object.keys(section).length > 0);
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function toCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) lines.push(headers.map((header) => csvCell(row[header])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

function exportStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

type TaskExportRow = {
  id: string;
  series_id: string | null;
  occurrence_key: string | null;
  list_id: string | null;
  title: string;
  notes: string;
  status: string;
  priority: string;
  due_date: string | null;
  due_time: string | null;
  reminder_offset_minutes: number | null;
  recurrence_rule: string | null;
  parent_id: string | null;
  sort_order: number;
  sensitivity: string;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

type SubscriptionExportRow = {
  id: string;
  name: string;
  category: string;
  amount_minor: number;
  currency: string;
  billing_cycle: string;
  next_renewal_date: string | null;
  auto_renew: number;
  quota: string;
  status: string;
  remind_days_before: number;
  account: string;
  notes: string;
  sensitivity: string;
  last_renewed_at: string | null;
  created_at: string;
  updated_at: string;
};

function buildExportJson(db: Db, config: AppConfig, userId: string): Record<string, unknown> {
  const tasks = db
    .prepare('SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC')
    .all(userId) as Record<string, unknown>[];
  const subscriptions = db
    .prepare(
      `SELECT id, name, category, amount_minor, currency, billing_cycle, next_renewal_date,
              auto_renew, quota, status, remind_days_before, account, notes, sensitivity,
              last_renewed_at, created_at, updated_at
       FROM subscriptions WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC`,
    )
    .all(userId) as Record<string, unknown>[];
  const lists = db
    .prepare('SELECT id, name, color, sort_order, created_at FROM lists WHERE user_id = ? ORDER BY sort_order ASC, created_at ASC')
    .all(userId);
  const tags = db
    .prepare('SELECT id, name, color, created_at FROM tags WHERE user_id = ? ORDER BY created_at ASC')
    .all(userId);
  const taskTags = db
    .prepare(
      `SELECT tt.task_id, tt.tag_id FROM task_tags tt
       JOIN tasks t ON t.id = tt.task_id
       WHERE t.user_id = ? AND t.deleted_at IS NULL`,
    )
    .all(userId);
  const folders = db
    .prepare(
      `SELECT id, parent_id, name, sort_order, created_at FROM folders
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC`,
    )
    .all(userId);
  const files = db
    .prepare(
      `SELECT id, folder_id, original_name, mime_type, size_bytes, sha256, description,
              is_favorite, sensitivity, created_at, updated_at
       FROM files WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`,
    )
    .all(userId);
  const fileTags = db
    .prepare(
      `SELECT ft.file_id, ft.tag_id FROM file_tags ft
       JOIN files f ON f.id = ft.file_id
       WHERE f.user_id = ? AND f.deleted_at IS NULL`,
    )
    .all(userId);
  const navGroups = db
    .prepare(
      `SELECT id, name, slug, color, sort_order, is_private, created_at, updated_at
       FROM nav_groups WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC`,
    )
    .all(userId);
  const navLinks = db
    .prepare(
      `SELECT l.id, l.group_id, l.title, l.description, l.icon_type, l.icon_value, l.url,
              l.internal_url, l.prefer_internal, l.open_in_new_tab, l.is_private, l.sort_order,
              l.created_at, l.updated_at
       FROM nav_links l JOIN nav_groups g ON g.id = l.group_id
       WHERE l.user_id = ? AND l.deleted_at IS NULL AND g.deleted_at IS NULL
       ORDER BY l.sort_order ASC`,
    )
    .all(userId);
  const renewals = db
    .prepare(
      `SELECT r.id, r.subscription_id, r.renewed_at, r.previous_state_json
       FROM subscription_renewals r JOIN subscriptions s ON s.id = r.subscription_id
       WHERE s.user_id = ? AND s.deleted_at IS NULL ORDER BY r.renewed_at ASC`,
    )
    .all(userId);

  return {
    app: 'daydeck',
    version: APP_VERSION,
    exportedAt: nowIso(),
    profile: getProfile(db, userId),
    settings: readSettingsDto(db, config, userId),
    lists,
    tags,
    tasks,
    taskTags,
    subscriptions,
    subscriptionRenewals: renewals,
    folders,
    files,
    fileTags,
    nav: { groups: navGroups, links: navLinks },
  };
}

function buildTasksCsv(db: Db, userId: string): string {
  const rows = db
    .prepare('SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC')
    .all(userId) as TaskExportRow[];
  return toCsv(
    [
      'id',
      'title',
      'notes',
      'status',
      'priority',
      'list_id',
      'due_date',
      'due_time',
      'reminder_offset_minutes',
      'recurrence_rule',
      'parent_id',
      'sensitivity',
      'completed_at',
      'created_at',
      'updated_at',
    ],
    rows.map((row) => ({ ...row })),
  );
}

function buildSubscriptionsCsv(db: Db, userId: string): string {
  const rows = db
    .prepare(
      `SELECT id, name, category, amount_minor, currency, billing_cycle, next_renewal_date,
              auto_renew, status, remind_days_before, account, notes, sensitivity,
              last_renewed_at, created_at, updated_at
       FROM subscriptions WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC, id ASC`,
    )
    .all(userId) as SubscriptionExportRow[];
  return toCsv(
    [
      'id',
      'name',
      'category',
      'amount_minor',
      'currency',
      'billing_cycle',
      'next_renewal_date',
      'auto_renew',
      'status',
      'remind_days_before',
      'account',
      'notes',
      'sensitivity',
      'last_renewed_at',
      'created_at',
      'updated_at',
    ],
    rows.map((row) => ({ ...row })),
  );
}

const ExportBody = z.object({
  format: z
    .enum(['json', 'tasks-csv', 'subscriptions-csv'], '导出格式仅支持 json / tasks-csv / subscriptions-csv')
    .default('json'),
});

export function registerSettingsRoutes(
  app: FastifyInstance,
  { db, config }: { db: Db; config: AppConfig },
): void {
  app.get('/api/settings', async (request, reply) => {
    const userId = currentUserId(request);
    return reply.send(readSettingsDto(db, config, userId));
  });

  app.patch('/api/settings', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(UpdateSettingsBody, request.body, reply);
    if (!body) return;
    if (!hasAnyUpdate(body)) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }
    if (body.files?.maxUploadBytes !== undefined) {
      if (body.files.maxUploadBytes > config.maxUploadBytes) {
        return sendError(
          reply,
          400,
          'VALIDATION_ERROR',
          `文件上限不能超过服务器硬上限 ${config.maxUploadBytes} 字节`,
        );
      }
    }
    const now = nowIso();
    const run = db.transaction(() => {
      if (body.profile?.displayName !== undefined) {
        db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(
          body.profile.displayName,
          userId,
        );
      }
      if (body.appearance?.theme !== undefined) {
        writeSetting(db, 'theme', body.appearance.theme, now);
      }
      if (body.reminders?.inAppEnabled !== undefined) {
        writeSetting(db, 'reminder_in_app_enabled', body.reminders.inAppEnabled, now);
      }
      if (body.reminders?.defaultTime !== undefined) {
        writeSetting(db, 'reminder_default_time', body.reminders.defaultTime, now);
      }
      if (body.reminders?.defaultOffsetMinutes !== undefined) {
        writeSetting(
          db,
          'reminder_default_offset_minutes',
          body.reminders.defaultOffsetMinutes,
          now,
        );
      }
      if (body.reminders?.subscriptionDefaultDays !== undefined) {
        writeSetting(
          db,
          'subscription_default_remind_days',
          body.reminders.subscriptionDefaultDays,
          now,
        );
      }
      if (body.privacy?.defaultSensitivity !== undefined) {
        writeSetting(db, 'sensitivity_default', body.privacy.defaultSensitivity, now);
      }
      if (body.files?.maxUploadBytes !== undefined) {
        writeSetting(db, 'file_max_upload_bytes', body.files.maxUploadBytes, now);
      }
      if (body.files?.thumbnailsEnabled !== undefined) {
        writeSetting(db, 'file_thumbnails_enabled', body.files.thumbnailsEnabled, now);
      }
    });
    run();
    return reply.send(readSettingsDto(db, config, userId));
  });

  app.post('/api/data/export', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(ExportBody, request.body ?? {}, reply);
    if (!body) return;
    const stamp = exportStamp(new Date());
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, no-store');
    if (body.format === 'json') {
      const payload = JSON.stringify(buildExportJson(db, config, userId), null, 2);
      reply.header('Content-Type', 'application/json; charset=utf-8');
      reply.header(
        'Content-Disposition',
        `attachment; filename="daydeck-export-${stamp}.json"`,
      );
      return reply.send(payload);
    }
    if (body.format === 'tasks-csv') {
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header(
        'Content-Disposition',
        `attachment; filename="daydeck-tasks-${stamp}.csv"`,
      );
      return reply.send(buildTasksCsv(db, userId));
    }
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header(
      'Content-Disposition',
      `attachment; filename="daydeck-subscriptions-${stamp}.csv"`,
    );
    return reply.send(buildSubscriptionsCsv(db, userId));
  });
}
