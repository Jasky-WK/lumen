import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { currentUserId, nowIso, parseBody, parsePagination, sendError } from './http.js';

export const RECYCLE_RETENTION_DAYS = 30;
const RETENTION_MS = RECYCLE_RETENTION_DAYS * 24 * 60 * 60 * 1000;

const RECYCLE_TYPES = ['task', 'subscription', 'file', 'folder'] as const;
export type RecycleType = (typeof RECYCLE_TYPES)[number];

type PurgeCounts = Record<RecycleType, number>;

type TaskRow = {
  id: string;
  user_id: string;
  parent_id: string | null;
  title: string;
  status: string;
  due_date: string | null;
  sensitivity: 'normal' | 'private';
  deleted_at: string | null;
};

type SubscriptionRow = {
  id: string;
  user_id: string;
  name: string;
  category: string;
  amount_minor: number;
  currency: string;
  billing_cycle: string;
  next_renewal_date: string | null;
  sensitivity: 'normal' | 'private';
  deleted_at: string | null;
};

type FileRow = {
  id: string;
  user_id: string;
  folder_id: string | null;
  original_name: string;
  stored_name: string;
  thumb_path: string | null;
  mime_type: string;
  size_bytes: number;
  sensitivity: 'normal' | 'private';
  deleted_at: string | null;
};

type FolderRow = {
  id: string;
  user_id: string;
  parent_id: string | null;
  name: string;
  deleted_at: string | null;
};

export type RecycleItemDto = {
  type: RecycleType;
  id: string;
  title: string;
  deletedAt: string;
  expiresAt: string;
  sensitivity: 'normal' | 'private';
  meta: Record<string, unknown>;
};

type RecycleCandidate = {
  type: RecycleType;
  id: string;
  title: string;
  deletedAt: string;
  sensitivity: 'normal' | 'private';
  meta: Record<string, unknown>;
  deletedAtMs: number;
};

type PurgeTarget = {
  type: RecycleType;
  id: string;
  deletedAt: string | null;
  sensitivity: 'normal' | 'private';
  storedName?: string;
  thumbPath?: string | null;
};

type CleanupOptions = {
  now?: Date;
};

export type RecycleCleanupResult = {
  purged: PurgeCounts;
  total: number;
  cutoff: string;
};

function emptyCounts(): PurgeCounts {
  return { task: 0, subscription: 0, file: 0, folder: 0 };
}

function isRecycleType(value: string): value is RecycleType {
  return (RECYCLE_TYPES as readonly string[]).includes(value);
}

export function expiresAtFor(deletedAt: string): string {
  return new Date(Date.parse(deletedAt) + RETENTION_MS).toISOString();
}

function maskedLabel(type: RecycleType, sensitivity: 'normal' | 'private'): string {
  const labels: Record<RecycleType, string> = {
    task: '任务',
    subscription: '订阅',
    file: '文件',
    folder: '文件夹',
  };
  return sensitivity === 'private' ? `私密${labels[type]}` : labels[type];
}

function toCandidate(item: Omit<RecycleCandidate, 'deletedAtMs'> & { deletedAtMs?: number }): RecycleCandidate {
  return { ...item, deletedAtMs: item.deletedAtMs ?? Date.parse(item.deletedAt) };
}

function safeChildPath(rootDir: string, name: string): string | null {
  if (!name || name !== path.basename(name)) return null;
  const root = path.resolve(rootDir);
  const resolved = path.resolve(root, name);
  if (!resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

function loadUserTasks(db: Db, userId: string, onlyDeleted: boolean): TaskRow[] {
  const sql = onlyDeleted
    ? 'SELECT id, user_id, parent_id, title, status, due_date, sensitivity, deleted_at FROM tasks WHERE user_id = ? AND deleted_at IS NOT NULL'
    : 'SELECT id, user_id, parent_id, title, status, due_date, sensitivity, deleted_at FROM tasks WHERE user_id = ?';
  return db.prepare(sql).all(userId) as TaskRow[];
}

/** 返回与根任务同一删除批次（deleted_at 相同）的子树任务（含根）。 */
function sameBatchTaskSubtree(tasks: TaskRow[], root: TaskRow): TaskRow[] {
  const byParent = new Map<string, TaskRow[]>();
  for (const row of tasks) {
    if (!row.parent_id) continue;
    const list = byParent.get(row.parent_id) ?? [];
    list.push(row);
    byParent.set(row.parent_id, list);
  }
  const out: TaskRow[] = [];
  const queue: TaskRow[] = [root];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || seen.has(current.id)) continue;
    seen.add(current.id);
    out.push(current);
    for (const child of byParent.get(current.id) ?? []) {
      if (child.deleted_at === root.deleted_at) queue.push(child);
    }
  }
  return out;
}

function listDeletedTasks(db: Db, userId: string): RecycleCandidate[] {
  const rows = loadUserTasks(db, userId, true);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const roots = rows.filter((row) => {
    if (!row.parent_id) return true;
    const parent = byId.get(row.parent_id);
    if (!parent) return true;
    return parent.deleted_at !== row.deleted_at;
  });
  return roots.map((row) => {
    const subtree = sameBatchTaskSubtree(rows, row);
    return toCandidate({
      type: 'task',
      id: row.id,
      title: row.title,
      deletedAt: row.deleted_at as string,
      sensitivity: row.sensitivity,
      meta: {
        status: row.status,
        dueDate: row.due_date,
        descendantCount: subtree.length - 1,
      },
    });
  });
}

function listDeletedSubscriptions(db: Db, userId: string): RecycleCandidate[] {
  const rows = db
    .prepare(
      `SELECT id, user_id, name, category, amount_minor, currency, billing_cycle,
              next_renewal_date, sensitivity, deleted_at
       FROM subscriptions
       WHERE user_id = ? AND deleted_at IS NOT NULL`,
    )
    .all(userId) as SubscriptionRow[];
  return rows.map((row) =>
    toCandidate({
      type: 'subscription',
      id: row.id,
      title: row.name,
      deletedAt: row.deleted_at as string,
      sensitivity: row.sensitivity,
      meta: {
        category: row.category,
        amountMinor: row.amount_minor,
        currency: row.currency,
        billingCycle: row.billing_cycle,
        nextRenewalDate: row.next_renewal_date,
      },
    }),
  );
}

function listDeletedFiles(db: Db, userId: string): RecycleCandidate[] {
  const rows = db
    .prepare(
      `SELECT id, user_id, folder_id, original_name, stored_name, thumb_path,
              mime_type, size_bytes, sensitivity, deleted_at
       FROM files
       WHERE user_id = ? AND deleted_at IS NOT NULL`,
    )
    .all(userId) as FileRow[];
  return rows.map((row) =>
    toCandidate({
      type: 'file',
      id: row.id,
      title: row.original_name,
      deletedAt: row.deleted_at as string,
      sensitivity: row.sensitivity,
      meta: {
        folderId: row.folder_id,
        sizeBytes: row.size_bytes,
        mimeType: row.mime_type,
      },
    }),
  );
}

function listDeletedFolders(db: Db, userId: string): RecycleCandidate[] {
  const rows = db
    .prepare(
      'SELECT id, user_id, parent_id, name, deleted_at FROM folders WHERE user_id = ? AND deleted_at IS NOT NULL',
    )
    .all(userId) as FolderRow[];
  return rows.map((row) =>
    toCandidate({
      type: 'folder',
      id: row.id,
      title: row.name,
      deletedAt: row.deleted_at as string,
      sensitivity: 'normal',
      meta: { parentId: row.parent_id },
    }),
  );
}

function listAllDeleted(db: Db, userId: string): RecycleCandidate[] {
  return [
    ...listDeletedTasks(db, userId),
    ...listDeletedSubscriptions(db, userId),
    ...listDeletedFiles(db, userId),
    ...listDeletedFolders(db, userId),
  ];
}

function candidateToDto(candidate: RecycleCandidate): RecycleItemDto {
  return {
    type: candidate.type,
    id: candidate.id,
    title: candidate.title,
    deletedAt: candidate.deletedAt,
    expiresAt: expiresAtFor(candidate.deletedAt),
    sensitivity: candidate.sensitivity,
    meta: candidate.meta,
  };
}

function writeCleanupNotification(
  db: Db,
  userId: string,
  targets: PurgeTarget[],
  now: string,
): void {
  if (targets.length === 0) return;
  const counts = emptyCounts();
  for (const target of targets) counts[target.type] += 1;
  const labels: Record<RecycleType, string> = {
    task: '任务',
    subscription: '订阅',
    file: '文件',
    folder: '文件夹',
  };
  const summary = RECYCLE_TYPES.filter((type) => counts[type] > 0)
    .map((type) => `${labels[type]} ${counts[type]} 项`)
    .join('、');
  const signature = targets
    .map((target) => `${target.type}:${target.id}`)
    .sort()
    .join(',');
  const hash = crypto.createHash('sha256').update(signature).digest('hex').slice(0, 24);
  const eventKey = `recycle_cleanup:${hash}`;
  db.prepare(
    `INSERT OR IGNORE INTO notification_log
       (id, user_id, event_key, type, ref_id, channel, ref_title, sent_at, status, error,
        attempt_count, next_attempt_at, read_at)
     VALUES (?, ?, ?, 'recycle_cleanup', NULL, 'in_app', ?, ?, 'sent', NULL, 1, NULL, NULL)`,
  ).run(`ntf_${crypto.randomUUID()}`, userId, eventKey, summary, now);
}

function purgeTargets(
  db: Db,
  config: AppConfig,
  userId: string,
  targets: PurgeTarget[],
  trigger: 'manual' | 'expired',
  now: string,
): PurgeCounts {
  const counts = emptyCounts();
  if (targets.length === 0) return counts;
  const unlinkPaths: string[] = [];
  const statement = db.prepare(
    `INSERT INTO recycle_purge_log
       (id, user_id, item_type, item_id, item_title_masked, deleted_at, purged_at, trigger)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const deleteTask = db.prepare(
    'DELETE FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL',
  );
  const deleteSubscription = db.prepare(
    'DELETE FROM subscriptions WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL',
  );
  const deleteFile = db.prepare(
    'DELETE FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL',
  );
  const deleteFolder = db.prepare(
    'DELETE FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL',
  );

  const run = db.transaction(() => {
    // 清理前先写日志（类型、ID、时间、脱敏标签），再进行物理删除。
    for (const target of targets) {
      statement.run(
        `rpl_${crypto.randomUUID()}`,
        userId,
        target.type,
        target.id,
        maskedLabel(target.type, target.sensitivity),
        target.deletedAt,
        now,
        trigger,
      );
    }
    writeCleanupNotification(db, userId, targets, now);
    for (const target of targets) {
      let changes = 0;
      if (target.type === 'task') changes = deleteTask.run(target.id, userId).changes;
      else if (target.type === 'subscription')
        changes = deleteSubscription.run(target.id, userId).changes;
      else if (target.type === 'file') changes = deleteFile.run(target.id, userId).changes;
      else changes = deleteFolder.run(target.id, userId).changes;
      if (changes > 0) {
        counts[target.type] += 1;
        if (target.type === 'file' && target.storedName) {
          const filePath = safeChildPath(config.filesDir, target.storedName);
          if (filePath) unlinkPaths.push(filePath);
          if (target.thumbPath) {
            const thumbName = path.basename(target.thumbPath);
            const thumbPath = safeChildPath(config.thumbsDir, thumbName);
            if (thumbPath) unlinkPaths.push(thumbPath);
          }
        }
      }
    }
  });
  run();

  for (const filePath of unlinkPaths) {
    try {
      fs.rmSync(filePath, { force: true });
    } catch {
      // 物理文件删除失败不阻塞回收站记录删除；孤儿文件由恢复演练清理。
    }
  }
  return counts;
}

function taskPurgeTargets(db: Db, userId: string, root: TaskRow): PurgeTarget[] {
  const rows = loadUserTasks(db, userId, false);
  return sameBatchTaskSubtree(rows, root).map((row) => ({
    type: 'task' as const,
    id: row.id,
    deletedAt: row.deleted_at,
    sensitivity: row.sensitivity,
  }));
}

function restoreTask(db: Db, userId: string, id: string, now: string): number | null {
  const rows = loadUserTasks(db, userId, false);
  const root = rows.find((row) => row.id === id && row.deleted_at !== null);
  if (!root) return null;
  const subtree = sameBatchTaskSubtree(rows, root);
  const restoredIds = new Set(subtree.map((row) => row.id));
  const update = db.prepare(
    'UPDATE tasks SET deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?',
  );
  const detach = db.prepare('UPDATE tasks SET parent_id = NULL WHERE id = ? AND user_id = ?');
  const run = db.transaction(() => {
    if (root.parent_id) {
      const parent = rows.find((row) => row.id === root.parent_id);
      if (!parent || (parent.deleted_at !== null && !restoredIds.has(parent.id))) {
        detach.run(root.id, userId);
      }
    }
    for (const row of subtree) update.run(now, row.id, userId);
  });
  run();
  return subtree.length;
}

function restoreSubscription(db: Db, userId: string, id: string, now: string): boolean {
  const result = db
    .prepare(
      `UPDATE subscriptions SET deleted_at = NULL, updated_at = ?
       WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL`,
    )
    .run(now, id, userId);
  return result.changes > 0;
}

function restoreFile(db: Db, userId: string, id: string, now: string): boolean {
  const row = db
    .prepare('SELECT folder_id FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL')
    .get(id, userId) as { folder_id: string | null } | undefined;
  if (!row) return false;
  const folderMissing =
    row.folder_id !== null &&
    !db
      .prepare('SELECT id FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(row.folder_id, userId);
  db.prepare(
    `UPDATE files SET deleted_at = NULL, folder_id = ?, updated_at = ?
     WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL`,
  ).run(folderMissing ? null : row.folder_id, now, id, userId);
  return true;
}

function restoreFolder(db: Db, userId: string, id: string, now: string): boolean {
  const row = db
    .prepare('SELECT parent_id FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL')
    .get(id, userId) as { parent_id: string | null } | undefined;
  if (!row) return false;
  const parentMissing =
    row.parent_id !== null &&
    !db
      .prepare('SELECT id FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(row.parent_id, userId);
  db.prepare(
    `UPDATE folders SET deleted_at = NULL, parent_id = ?
     WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL`,
  ).run(parentMissing ? null : row.parent_id, id, userId);
  return true;
}

function purgeOne(
  db: Db,
  config: AppConfig,
  userId: string,
  type: RecycleType,
  id: string,
  now: string,
): PurgeCounts | null {
  if (type === 'task') {
    const rows = loadUserTasks(db, userId, false);
    const root = rows.find((row) => row.id === id && row.deleted_at !== null);
    if (!root) return null;
    return purgeTargets(db, config, userId, taskPurgeTargets(db, userId, root), 'manual', now);
  }
  if (type === 'subscription') {
    const row = db
      .prepare(
        'SELECT id, sensitivity, deleted_at FROM subscriptions WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL',
      )
      .get(id, userId) as { id: string; sensitivity: 'normal' | 'private'; deleted_at: string } | undefined;
    if (!row) return null;
    return purgeTargets(
      db,
      config,
      userId,
      [{ type, id, deletedAt: row.deleted_at, sensitivity: row.sensitivity }],
      'manual',
      now,
    );
  }
  if (type === 'file') {
    const row = db
      .prepare(
        `SELECT id, stored_name, thumb_path, sensitivity, deleted_at
         FROM files WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL`,
      )
      .get(id, userId) as
      | {
          id: string;
          stored_name: string;
          thumb_path: string | null;
          sensitivity: 'normal' | 'private';
          deleted_at: string;
        }
      | undefined;
    if (!row) return null;
    return purgeTargets(
      db,
      config,
      userId,
      [
        {
          type,
          id,
          deletedAt: row.deleted_at,
          sensitivity: row.sensitivity,
          storedName: row.stored_name,
          thumbPath: row.thumb_path,
        },
      ],
      'manual',
      now,
    );
  }
  const folder = db
    .prepare('SELECT id, deleted_at FROM folders WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL')
    .get(id, userId) as { id: string; deleted_at: string } | undefined;
  if (!folder) return null;
  return purgeTargets(
    db,
    config,
    userId,
    [{ type: 'folder', id, deletedAt: folder.deleted_at, sensitivity: 'normal' }],
    'manual',
    now,
  );
}

function purgeMany(
  db: Db,
  config: AppConfig,
  userId: string,
  type: RecycleType | undefined,
  now: string,
): PurgeCounts {
  const targets: PurgeTarget[] = [];
  if (!type || type === 'task') {
    const rows = loadUserTasks(db, userId, true);
    for (const row of rows) {
      targets.push({
        type: 'task',
        id: row.id,
        deletedAt: row.deleted_at,
        sensitivity: row.sensitivity,
      });
    }
  }
  if (!type || type === 'subscription') {
    const rows = db
      .prepare(
        'SELECT id, sensitivity, deleted_at FROM subscriptions WHERE user_id = ? AND deleted_at IS NOT NULL',
      )
      .all(userId) as Array<{ id: string; sensitivity: 'normal' | 'private'; deleted_at: string }>;
    for (const row of rows) {
      targets.push({
        type: 'subscription',
        id: row.id,
        deletedAt: row.deleted_at,
        sensitivity: row.sensitivity,
      });
    }
  }
  if (!type || type === 'file') {
    const rows = db
      .prepare(
        'SELECT id, stored_name, thumb_path, sensitivity, deleted_at FROM files WHERE user_id = ? AND deleted_at IS NOT NULL',
      )
      .all(userId) as Array<{
      id: string;
      stored_name: string;
      thumb_path: string | null;
      sensitivity: 'normal' | 'private';
      deleted_at: string;
    }>;
    for (const row of rows) {
      targets.push({
        type: 'file',
        id: row.id,
        deletedAt: row.deleted_at,
        sensitivity: row.sensitivity,
        storedName: row.stored_name,
        thumbPath: row.thumb_path,
      });
    }
  }
  if (!type || type === 'folder') {
    const rows = db
      .prepare('SELECT id, deleted_at FROM folders WHERE user_id = ? AND deleted_at IS NOT NULL')
      .all(userId) as Array<{ id: string; deleted_at: string }>;
    for (const row of rows) {
      targets.push({
        type: 'folder',
        id: row.id,
        deletedAt: row.deleted_at,
        sensitivity: 'normal',
      });
    }
  }
  return purgeTargets(db, config, userId, targets, 'manual', now);
}

/**
 * 回收站 30 天过期清理：物理清除 deleted_at 超过保留期的任务、订阅、文件与文件夹，
 * 清理前按项写入脱敏日志，文件仅在此时移除 /data/files 与 /data/thumbs 实体。
 */
export function runRecycleCleanup(
  db: Db,
  config: AppConfig,
  options: CleanupOptions = {},
): RecycleCleanupResult {
  const nowDate = options.now ?? new Date();
  const now = nowDate.toISOString();
  const cutoff = new Date(nowDate.getTime() - RETENTION_MS).toISOString();
  const purged = emptyCounts();

  const users = db.prepare('SELECT DISTINCT user_id FROM tasks WHERE deleted_at IS NOT NULL AND deleted_at <= ? UNION SELECT DISTINCT user_id FROM subscriptions WHERE deleted_at IS NOT NULL AND deleted_at <= ? UNION SELECT DISTINCT user_id FROM files WHERE deleted_at IS NOT NULL AND deleted_at <= ? UNION SELECT DISTINCT user_id FROM folders WHERE deleted_at IS NOT NULL AND deleted_at <= ?').all(cutoff, cutoff, cutoff, cutoff) as Array<{ user_id: string }>;

  for (const { user_id: userId } of users) {
    const targets: PurgeTarget[] = [];
    const tasks = db
      .prepare(
        'SELECT id, sensitivity, deleted_at FROM tasks WHERE user_id = ? AND deleted_at IS NOT NULL AND deleted_at <= ?',
      )
      .all(userId, cutoff) as Array<{ id: string; sensitivity: 'normal' | 'private'; deleted_at: string }>;
    for (const row of tasks) {
      targets.push({
        type: 'task',
        id: row.id,
        deletedAt: row.deleted_at,
        sensitivity: row.sensitivity,
      });
    }
    const subscriptions = db
      .prepare(
        'SELECT id, sensitivity, deleted_at FROM subscriptions WHERE user_id = ? AND deleted_at IS NOT NULL AND deleted_at <= ?',
      )
      .all(userId, cutoff) as Array<{ id: string; sensitivity: 'normal' | 'private'; deleted_at: string }>;
    for (const row of subscriptions) {
      targets.push({
        type: 'subscription',
        id: row.id,
        deletedAt: row.deleted_at,
        sensitivity: row.sensitivity,
      });
    }
    const files = db
      .prepare(
        `SELECT id, stored_name, thumb_path, sensitivity, deleted_at
         FROM files WHERE user_id = ? AND deleted_at IS NOT NULL AND deleted_at <= ?`,
      )
      .all(userId, cutoff) as Array<{
      id: string;
      stored_name: string;
      thumb_path: string | null;
      sensitivity: 'normal' | 'private';
      deleted_at: string;
    }>;
    for (const row of files) {
      targets.push({
        type: 'file',
        id: row.id,
        deletedAt: row.deleted_at,
        sensitivity: row.sensitivity,
        storedName: row.stored_name,
        thumbPath: row.thumb_path,
      });
    }
    const folders = db
      .prepare(
        'SELECT id, deleted_at FROM folders WHERE user_id = ? AND deleted_at IS NOT NULL AND deleted_at <= ?',
      )
      .all(userId, cutoff) as Array<{ id: string; deleted_at: string }>;
    for (const row of folders) {
      targets.push({
        type: 'folder',
        id: row.id,
        deletedAt: row.deleted_at,
        sensitivity: 'normal',
      });
    }
    const counts = purgeTargets(db, config, userId, targets, 'expired', now);
    for (const type of RECYCLE_TYPES) purged[type] += counts[type];
  }

  const total = RECYCLE_TYPES.reduce((sum, type) => sum + purged[type], 0);
  return { purged, total, cutoff };
}

const ListQuery = z.object({
  type: z.enum(RECYCLE_TYPES).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  page_size: z.coerce.number().int().min(1).max(200).optional(),
});

const PurgeBody = z.object({
  type: z.enum(RECYCLE_TYPES).optional(),
  id: z.string().min(1).optional(),
  all: z.boolean().optional(),
});

export function registerRecycleRoutes(
  app: FastifyInstance,
  { db, config }: { db: Db; config: AppConfig },
): void {
  app.get('/api/recycle', async (request, reply) => {
    const userId = currentUserId(request);
    const parsed = ListQuery.safeParse(request.query);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数无效');
    }
    const query = parsed.data;
    const { page, pageSize, offset } = parsePagination(
      query as Record<string, unknown>,
      50,
    );
    const all = listAllDeleted(db, userId);
    const counts = emptyCounts();
    for (const item of all) counts[item.type] += 1;
    const filtered = query.type ? all.filter((item) => item.type === query.type) : all;
    filtered.sort((a, b) => {
      if (b.deletedAtMs !== a.deletedAtMs) return b.deletedAtMs - a.deletedAtMs;
      return a.id.localeCompare(b.id);
    });
    const items = filtered.slice(offset, offset + pageSize).map(candidateToDto);
    return reply.send({
      items,
      total: filtered.length,
      page,
      pageSize,
      hasMore: offset + items.length < filtered.length,
      counts,
      retentionDays: RECYCLE_RETENTION_DAYS,
      serverTime: nowIso(),
    });
  });

  app.post('/api/recycle/:type/:id/restore', async (request, reply) => {
    const userId = currentUserId(request);
    const { type, id } = request.params as { type: string; id: string };
    if (!isRecycleType(type)) {
      return sendError(reply, 400, 'INVALID_RECYCLE_TYPE', '不支持的回收站对象类型');
    }
    const now = nowIso();
    if (type === 'task') {
      const restored = restoreTask(db, userId, id, now);
      if (restored === null) return sendError(reply, 404, 'RECYCLE_ITEM_NOT_FOUND', '回收站中不存在该项');
      return reply.send({ type, id, restored: true, restoredCount: restored });
    }
    if (type === 'subscription') {
      if (!restoreSubscription(db, userId, id, now))
        return sendError(reply, 404, 'RECYCLE_ITEM_NOT_FOUND', '回收站中不存在该项');
      return reply.send({ type, id, restored: true, restoredCount: 1 });
    }
    if (type === 'file') {
      if (!restoreFile(db, userId, id, now))
        return sendError(reply, 404, 'RECYCLE_ITEM_NOT_FOUND', '回收站中不存在该项');
      return reply.send({ type, id, restored: true, restoredCount: 1 });
    }
    if (!restoreFolder(db, userId, id, now))
      return sendError(reply, 404, 'RECYCLE_ITEM_NOT_FOUND', '回收站中不存在该项');
    return reply.send({ type, id, restored: true, restoredCount: 1 });
  });

  app.post('/api/recycle/purge', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(PurgeBody, request.body, reply);
    if (!body) return;
    const now = nowIso();
    if (body.all) {
      if (body.id) {
        return sendError(reply, 400, 'VALIDATION_ERROR', 'all=true 时不能同时指定 id');
      }
      const purged = purgeMany(db, config, userId, body.type, now);
      const total = RECYCLE_TYPES.reduce((sum, type) => sum + purged[type], 0);
      return reply.send({ purged, total });
    }
    if (!body.type || !body.id) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '请提供 type + id，或 all=true');
    }
    const purged = purgeOne(db, config, userId, body.type, body.id, now);
    if (!purged) return sendError(reply, 404, 'RECYCLE_ITEM_NOT_FOUND', '回收站中不存在该项');
    const total = RECYCLE_TYPES.reduce((sum, type) => sum + purged[type], 0);
    return reply.send({ purged, total });
  });
}
