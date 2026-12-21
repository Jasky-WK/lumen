import crypto from 'node:crypto';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { diffDays, todayInTimeZone, zonedDateTimeToUtcMs } from './time.js';
import { isInAppRemindersEnabled } from './settings.js';

export const MASKED_NOTIFICATION_TITLE = '有 1 条提醒';

const DEFAULT_REMINDER_OFFSET_MINUTES = 15;
const DEFAULT_REMINDER_TIME = '09:00';
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export type TaskReminderResult = { created: number; evaluated: number };
export type RenewalReminderResult = { created: number; evaluated: number };
export type OverdueSummaryResult = { created: number; overdueCount: number; date: string };

type TaskReminderRow = {
  id: string;
  user_id: string;
  title: string;
  due_date: string;
  due_time: string | null;
  reminder_offset_minutes: number | null;
  sensitivity: 'normal' | 'private';
};

type SubscriptionReminderRow = {
  id: string;
  user_id: string;
  name: string;
  next_renewal_date: string;
  remind_days_before: number;
  sensitivity: 'normal' | 'private';
};

function readSettingRaw(db: Db, key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

function readNumberSetting(db: Db, key: string, fallback: number): number {
  const raw = readSettingRaw(db, key);
  if (raw === null) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0) return parsed;
  } catch {
    // 兼容非 JSON 数字文本
  }
  const numeric = Number(raw);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : fallback;
}

function readStringSetting(db: Db, key: string, fallback: string): string {
  const raw = readSettingRaw(db, key);
  if (raw === null) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === 'string' && TIME_RE.test(parsed)) return parsed;
  } catch {
    // 兼容未加引号的字符串文本
  }
  return TIME_RE.test(raw) ? raw : fallback;
}

function createInAppNotification(
  db: Db,
  input: {
    userId: string;
    eventKey: string;
    type: string;
    refId: string | null;
    refTitle: string;
    nowIso: string;
  },
): boolean {
  const id = `ntf_${crypto.randomUUID()}`;
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO notification_log
         (id, user_id, event_key, type, ref_id, channel, ref_title, sent_at, status, error,
          attempt_count, next_attempt_at, read_at)
       VALUES (?, ?, ?, ?, ?, 'in_app', ?, ?, 'sent', NULL, 1, NULL, NULL)`,
    )
    .run(
      id,
      input.userId,
      input.eventKey,
      input.type,
      input.refId,
      input.refTitle,
      input.nowIso,
    );
  return result.changes > 0;
}

/**
 * 任务提醒：due_date + due_time - reminder_offset_minutes <= now 且为 todo。
 * 无 due_time 用设置 reminder_default_time（默认 09:00）；无偏移用 reminder_default_offset_minutes（默认 15）。
 * 私密任务仅写入脱敏标题「有 1 条提醒」。
 */
export function runTaskReminders(
  db: Db,
  config: AppConfig,
  now: Date = new Date(),
): TaskReminderResult {
  if (!isInAppRemindersEnabled(db)) return { created: 0, evaluated: 0 };
  const nowMs = now.getTime();
  const nowIso = new Date(nowMs).toISOString();
  const defaultOffset = readNumberSetting(
    db,
    'reminder_default_offset_minutes',
    DEFAULT_REMINDER_OFFSET_MINUTES,
  );
  const defaultTime = readStringSetting(db, 'reminder_default_time', DEFAULT_REMINDER_TIME);

  const rows = db
    .prepare(
      `SELECT id, user_id, title, due_date, due_time, reminder_offset_minutes, sensitivity
       FROM tasks
       WHERE deleted_at IS NULL AND status = 'todo' AND due_date IS NOT NULL`,
    )
    .all() as TaskReminderRow[];

  let evaluated = 0;
  let created = 0;
  for (const row of rows) {
    const dueTime = row.due_time ?? defaultTime;
    const offset = row.reminder_offset_minutes ?? defaultOffset;
    let dueMs: number;
    try {
      dueMs = zonedDateTimeToUtcMs(config.tz, row.due_date, dueTime);
    } catch {
      continue;
    }
    const remindAt = dueMs - offset * 60_000;
    if (!Number.isFinite(remindAt) || remindAt > nowMs) continue;
    evaluated += 1;
    const refTitle = row.sensitivity === 'private' ? MASKED_NOTIFICATION_TITLE : row.title;
    const eventKey = `task_reminder:${row.id}:${row.due_date}:in_app`;
    if (
      createInAppNotification(db, {
        userId: row.user_id,
        eventKey,
        type: 'task_reminder',
        refId: row.id,
        refTitle,
        nowIso,
      })
    ) {
      created += 1;
    }
  }
  return { created, evaluated };
}

/** 订阅续费提醒：active 且 next_renewal_date - 今天 <= remind_days_before。 */
export function runSubscriptionRenewalReminders(
  db: Db,
  config: AppConfig,
  now: Date = new Date(),
): RenewalReminderResult {
  if (!isInAppRemindersEnabled(db)) return { created: 0, evaluated: 0 };
  const nowMs = now.getTime();
  const nowIso = new Date(nowMs).toISOString();
  const today = todayInTimeZone(config.tz, new Date(nowMs));

  const rows = db
    .prepare(
      `SELECT id, user_id, name, next_renewal_date, remind_days_before, sensitivity
       FROM subscriptions
       WHERE deleted_at IS NULL AND status = 'active' AND next_renewal_date IS NOT NULL`,
    )
    .all() as SubscriptionReminderRow[];

  let evaluated = 0;
  let created = 0;
  for (const row of rows) {
    const daysUntil = diffDays(today, row.next_renewal_date);
    if (daysUntil > row.remind_days_before) continue;
    evaluated += 1;
    const refTitle = row.sensitivity === 'private' ? MASKED_NOTIFICATION_TITLE : row.name;
    const eventKey = `subscription_renewal:${row.id}:${row.next_renewal_date}:in_app`;
    if (
      createInAppNotification(db, {
        userId: row.user_id,
        eventKey,
        type: 'subscription_renewal',
        refId: row.id,
        refTitle,
        nowIso,
      })
    ) {
      created += 1;
    }
  }
  return { created, evaluated };
}

/** 逾期摘要：每天每个用户最多一条（event_key 含本地日期）。 */
export function runOverdueSummary(
  db: Db,
  config: AppConfig,
  now: Date = new Date(),
): OverdueSummaryResult {
  const nowMs = now.getTime();
  const nowIso = new Date(nowMs).toISOString();
  const today = todayInTimeZone(config.tz, new Date(nowMs));
  if (!isInAppRemindersEnabled(db)) return { created: 0, overdueCount: 0, date: today };

  const rows = db
    .prepare(
      `SELECT user_id, COUNT(*) AS count
       FROM tasks
       WHERE deleted_at IS NULL AND status = 'todo' AND due_date IS NOT NULL AND due_date < ?
       GROUP BY user_id`,
    )
    .all(today) as Array<{ user_id: string; count: number }>;

  let created = 0;
  let overdueCount = 0;
  for (const row of rows) {
    overdueCount += row.count;
    if (row.count <= 0) continue;
    const eventKey = `overdue_summary:${today}:in_app`;
    if (
      createInAppNotification(db, {
        userId: row.user_id,
        eventKey,
        type: 'overdue_summary',
        refId: null,
        refTitle: `${row.count} 项任务已逾期`,
        nowIso,
      })
    ) {
      created += 1;
    }
  }
  return { created, overdueCount, date: today };
}
