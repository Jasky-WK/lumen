import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { currentUserId, nowIso, parseBody, sendError } from './http.js';
import { MASKED_NOTIFICATION_TITLE } from './reminders.js';

type NotificationRow = {
  id: string;
  user_id: string;
  event_key: string;
  type: string;
  ref_id: string | null;
  channel: string;
  ref_title: string;
  sent_at: string | null;
  status: 'pending' | 'sent' | 'failed';
  error: string | null;
  attempt_count: number;
  next_attempt_at: string | null;
  read_at: string | null;
};

const TYPE_LABELS: Record<string, string> = {
  task_reminder: '任务提醒',
  overdue_summary: '逾期摘要',
  subscription_renewal: '续费提醒',
  recycle_cleanup: '回收站清理',
};

const NotificationsQuery = z.object({
  all: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const ReadBody = z.object({
  ids: z.array(z.string().min(1)).max(200).optional(),
  all: z.boolean().optional(),
});

function notificationBody(row: NotificationRow): string {
  if (row.ref_title === MASKED_NOTIFICATION_TITLE) {
    return '有 1 条提醒，请打开查看';
  }
  switch (row.type) {
    case 'task_reminder':
      return `任务「${row.ref_title}」即将到期`;
    case 'overdue_summary':
      return row.ref_title;
    case 'subscription_renewal':
      return `订阅「${row.ref_title}」即将续费`;
    case 'recycle_cleanup':
      return `回收站已清理：${row.ref_title}`;
    default:
      return row.ref_title;
  }
}

function toNotificationDto(row: NotificationRow) {
  return {
    id: row.id,
    type: row.type,
    refId: row.ref_id,
    title: TYPE_LABELS[row.type] ?? '提醒',
    body: notificationBody(row),
    refTitle: row.ref_title,
    channel: row.channel,
    status: row.status,
    error: row.error,
    sentAt: row.sent_at,
    readAt: row.read_at,
  };
}

function countUnread(db: Db, userId: string): number {
  const row = db
    .prepare(
      'SELECT COUNT(*) AS count FROM notification_log WHERE user_id = ? AND read_at IS NULL',
    )
    .get(userId) as { count: number };
  return row.count;
}

function channelStatus(config: AppConfig) {
  return {
    inApp: { label: '站内通知', configured: true, available: true, status: 'active' },
    webPush: {
      label: 'Web Push',
      configured: Boolean(config.vapid.enabled),
      available: false,
      status: config.vapid.enabled ? 'not_implemented' : 'not_configured',
    },
  };
}

function parseTruthy(value: string | undefined): boolean {
  if (!value) return false;
  return value === '1' || value.toLowerCase() === 'true' || value.toLowerCase() === 'yes';
}

export function registerNotificationRoutes(
  app: FastifyInstance,
  { db, config }: { db: Db; config: AppConfig },
): void {
  app.get('/api/notifications', async (request, reply) => {
    const userId = currentUserId(request);
    const parsed = NotificationsQuery.safeParse(request.query);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数无效');
    }
    const query = parsed.data;
    const includeRead = parseTruthy(query.all);
    const limit = query.limit ?? 50;
    const rows = db
      .prepare(
        `SELECT * FROM notification_log
         WHERE user_id = ? ${includeRead ? '' : 'AND read_at IS NULL'}
         ORDER BY COALESCE(sent_at, '') DESC, id DESC
         LIMIT ?`,
      )
      .all(userId, limit) as NotificationRow[];
    return reply.send({
      items: rows.map(toNotificationDto),
      unreadCount: countUnread(db, userId),
      channels: channelStatus(config),
      serverTime: nowIso(),
    });
  });

  app.post('/api/notifications/read', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(ReadBody, request.body, reply);
    if (!body) return;
    const hasIds = Array.isArray(body.ids) && body.ids.length > 0;
    if (!body.all && !hasIds) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '请提供要标记已读的通知 ID 或 all=true');
    }
    const now = nowIso();
    let updated = 0;
    const run = db.transaction(() => {
      if (body.all) {
        const result = db
          .prepare(
            'UPDATE notification_log SET read_at = ? WHERE user_id = ? AND read_at IS NULL',
          )
          .run(now, userId);
        updated = result.changes;
      } else if (body.ids) {
        const uniqueIds = Array.from(new Set(body.ids));
        const placeholders = uniqueIds.map(() => '?').join(',');
        const result = db
          .prepare(
            `UPDATE notification_log SET read_at = ?
             WHERE user_id = ? AND read_at IS NULL AND id IN (${placeholders})`,
          )
          .run(now, userId, ...uniqueIds);
        updated = result.changes;
      }
    });
    run();
    return reply.send({ updated, unreadCount: countUnread(db, userId) });
  });
}
