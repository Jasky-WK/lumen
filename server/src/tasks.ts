import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { currentUserId, nowIso, parseBody, sendError } from './http.js';
import { nextOccurrence, parseRecurrenceRule } from './recurrence.js';
import { getDefaultSensitivity } from './settings.js';
import { addDays, diffDays, isValidDateString, todayInTimeZone } from './time.js';

const DEFAULT_LIST_ID = 'list_inbox';
const UNDO_WINDOW_MS = 8000;

type TaskStatus = 'todo' | 'doing' | 'done' | 'archived';
type TaskPriority = 'low' | 'medium' | 'high';
type Sensitivity = 'normal' | 'private';

type TaskRow = {
  id: string;
  user_id: string;
  series_id: string | null;
  occurrence_key: string | null;
  list_id: string | null;
  title: string;
  notes: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  due_time: string | null;
  reminder_offset_minutes: number | null;
  recurrence_rule: string | null;
  parent_id: string | null;
  sort_order: number;
  sensitivity: Sensitivity;
  deleted_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

type ListRow = {
  id: string;
  user_id: string;
  name: string;
  color: string;
  sort_order: number;
  created_at: string;
};

type TagRow = {
  id: string;
  user_id: string;
  name: string;
  color: string;
  created_at: string;
};

type CompletionRow = {
  id: string;
  task_id: string;
  completed_at: string;
  previous_state_json: string;
  generated_task_id: string | null;
  undo_expires_at: string;
};

type RestorableTask = Omit<TaskRow, 'user_id'>;

type CompletionSnapshot = {
  task: RestorableTask;
  descendants: RestorableTask[];
  generated: { task: RestorableTask; descendants: RestorableTask[] } | null;
};

type TagDto = { id: string; name: string; color: string };

type TaskDto = {
  id: string;
  seriesId: string | null;
  occurrenceKey: string | null;
  listId: string | null;
  title: string;
  notes: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  dueTime: string | null;
  reminderOffsetMinutes: number | null;
  recurrenceRule: string | null;
  parentId: string | null;
  sortOrder: number;
  sensitivity: Sensitivity;
  deletedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  tags: TagDto[];
  subtaskCount: number;
  completedSubtaskCount: number;
  children?: TaskDto[];
};

const RESTORE_COLUMNS = [
  'series_id',
  'occurrence_key',
  'list_id',
  'title',
  'notes',
  'status',
  'priority',
  'due_date',
  'due_time',
  'reminder_offset_minutes',
  'recurrence_rule',
  'parent_id',
  'sort_order',
  'sensitivity',
  'deleted_at',
  'completed_at',
  'created_at',
  'updated_at',
] as const satisfies ReadonlyArray<keyof RestorableTask>;

const DATE_MESSAGE = '日期格式无效（应为 YYYY-MM-DD）';
const dateString = z.string().refine((value) => isValidDateString(value), DATE_MESSAGE);
const timeString = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式无效（应为 HH:MM）');
const colorString = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, '颜色格式无效（应为 #RRGGBB）');
const recurrenceString = z
  .string()
  .trim()
  .min(1, '重复规则不能为空')
  .superRefine((value, ctx) => {
    try {
      parseRecurrenceRule(value);
    } catch (error) {
      ctx.addIssue({
        code: 'custom',
        message: error instanceof Error ? error.message : '重复规则无效',
      });
    }
  });

const nullableDate = dateString.nullable().optional();
const nullableTime = timeString.nullable().optional();
const nullableRecurrence = recurrenceString.nullable().optional();

const CreateTaskBody = z.object({
  title: z.string().trim().min(1, '任务标题不能为空').max(200, '标题过长'),
  notes: z.string().max(10_000, '备注过长').optional(),
  listId: z.string().nullable().optional(),
  status: z.enum(['todo', 'doing']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  dueDate: nullableDate,
  dueTime: nullableTime,
  reminderOffsetMinutes: z.number().int().min(0).max(10_080).nullable().optional(),
  recurrenceRule: nullableRecurrence,
  parentId: z.string().nullable().optional(),
  sensitivity: z.enum(['normal', 'private']).optional(),
  tagIds: z.array(z.string().min(1)).max(50).optional(),
  subtasks: z
    .array(z.string().trim().min(1, '子任务标题不能为空').max(200, '子任务标题过长'))
    .max(100)
    .optional(),
  sortOrder: z.number().int().min(0).optional(),
});

const UpdateTaskBody = z.object({
  title: z.string().trim().min(1, '任务标题不能为空').max(200, '标题过长').optional(),
  notes: z.string().max(10_000, '备注过长').optional(),
  listId: z.string().nullable().optional(),
  status: z.enum(['todo', 'doing', 'archived']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  dueDate: nullableDate,
  dueTime: nullableTime,
  reminderOffsetMinutes: z.number().int().min(0).max(10_080).nullable().optional(),
  recurrenceRule: nullableRecurrence,
  parentId: z.string().nullable().optional(),
  sensitivity: z.enum(['normal', 'private']).optional(),
  tagIds: z.array(z.string().min(1)).max(50).optional(),
  sortOrder: z.number().int().min(0).optional(),
});

const ReorderBody = z.object({
  sortOrder: z.number().int().min(0),
  parentId: z.string().nullable().optional(),
});

const ListTasksQuery = z.object({
  status: z.string().optional(),
  listId: z.string().optional(),
  tagId: z.string().optional(),
  parentId: z.string().optional(),
  search: z.string().optional(),
  dueFrom: z.string().optional(),
  dueTo: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  page_size: z.coerce.number().int().min(1).max(200).optional(),
});

const TodayQuery = z.object({
  date: dateString.optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

const CreateListBody = z.object({
  name: z.string().trim().min(1, '清单名称不能为空').max(80, '清单名称过长'),
  color: colorString.optional(),
  sortOrder: z.number().int().min(0).optional(),
});

const UpdateListBody = z.object({
  name: z.string().trim().min(1, '清单名称不能为空').max(80, '清单名称过长').optional(),
  color: colorString.optional(),
  sortOrder: z.number().int().min(0).optional(),
});

const CreateTagBody = z.object({
  name: z.string().trim().min(1, '标签名称不能为空').max(50, '标签名称过长'),
  color: colorString.optional(),
});

const UpdateTagBody = z.object({
  name: z.string().trim().min(1, '标签名称不能为空').max(50, '标签名称过长').optional(),
  color: colorString.optional(),
});

function getTaskRowById(db: Db, userId: string, id: string): TaskRow | undefined {
  return db
    .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as TaskRow | undefined;
}

function getListRow(db: Db, userId: string, id: string): ListRow | undefined {
  return db.prepare('SELECT * FROM lists WHERE id = ? AND user_id = ?').get(id, userId) as
    | ListRow
    | undefined;
}

function getTagRow(db: Db, userId: string, id: string): TagRow | undefined {
  return db.prepare('SELECT * FROM tags WHERE id = ? AND user_id = ?').get(id, userId) as
    | TagRow
    | undefined;
}

function restorable(row: TaskRow): RestorableTask {
  const { user_id: userId, ...rest } = row;
  void userId;
  return rest;
}

function loadTagsByTask(db: Db, userId: string): Map<string, TagDto[]> {
  const rows = db
    .prepare(
      `SELECT tt.task_id AS task_id, tg.id AS id, tg.name AS name, tg.color AS color
       FROM task_tags tt
       JOIN tags tg ON tg.id = tt.tag_id
       JOIN tasks t ON t.id = tt.task_id
       WHERE t.user_id = ? AND t.deleted_at IS NULL
       ORDER BY tg.name ASC, tg.created_at ASC`,
    )
    .all(userId) as Array<{ task_id: string; id: string; name: string; color: string }>;
  const map = new Map<string, TagDto[]>();
  for (const row of rows) {
    const list = map.get(row.task_id) ?? [];
    list.push({ id: row.id, name: row.name, color: row.color });
    map.set(row.task_id, list);
  }
  return map;
}

function loadSubtaskCounts(db: Db, userId: string): Map<string, { total: number; done: number }> {
  const rows = db
    .prepare(
      `SELECT parent_id,
              COUNT(*) AS total,
              SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done
       FROM tasks
       WHERE user_id = ? AND deleted_at IS NULL AND parent_id IS NOT NULL
       GROUP BY parent_id`,
    )
    .all(userId) as Array<{ parent_id: string; total: number; done: number | null }>;
  const map = new Map<string, { total: number; done: number }>();
  for (const row of rows) {
    map.set(row.parent_id, { total: row.total, done: row.done ?? 0 });
  }
  return map;
}

function taskRowToDto(
  row: TaskRow,
  tagsByTask: Map<string, TagDto[]>,
  counts: Map<string, { total: number; done: number }>,
): TaskDto {
  const countsFor = counts.get(row.id);
  return {
    id: row.id,
    seriesId: row.series_id,
    occurrenceKey: row.occurrence_key,
    listId: row.list_id,
    title: row.title,
    notes: row.notes,
    status: row.status,
    priority: row.priority,
    dueDate: row.due_date,
    dueTime: row.due_time,
    reminderOffsetMinutes: row.reminder_offset_minutes,
    recurrenceRule: row.recurrence_rule,
    parentId: row.parent_id,
    sortOrder: row.sort_order,
    sensitivity: row.sensitivity,
    deletedAt: row.deleted_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    tags: tagsByTask.get(row.id) ?? [],
    subtaskCount: countsFor?.total ?? 0,
    completedSubtaskCount: countsFor?.done ?? 0,
  };
}

function getTaskDetail(db: Db, userId: string, id: string): TaskDto | null {
  const row = getTaskRowById(db, userId, id);
  if (!row) return null;
  const rows = db
    .prepare(
      'SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC',
    )
    .all(userId) as TaskRow[];
  const byParent = new Map<string, TaskRow[]>();
  for (const item of rows) {
    if (!item.parent_id) continue;
    const list = byParent.get(item.parent_id) ?? [];
    list.push(item);
    byParent.set(item.parent_id, list);
  }
  const tagsByTask = loadTagsByTask(db, userId);
  const counts = loadSubtaskCounts(db, userId);
  const build = (current: TaskRow): TaskDto => ({
    ...taskRowToDto(current, tagsByTask, counts),
    children: (byParent.get(current.id) ?? []).map(build),
  });
  return build(row);
}

function collectDescendants(db: Db, userId: string, rootId: string): TaskRow[] {
  const rows = db
    .prepare(
      'SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC',
    )
    .all(userId) as TaskRow[];
  const byParent = new Map<string, TaskRow[]>();
  for (const row of rows) {
    if (!row.parent_id) continue;
    const list = byParent.get(row.parent_id) ?? [];
    list.push(row);
    byParent.set(row.parent_id, list);
  }
  const out: TaskRow[] = [];
  const queue = [...(byParent.get(rootId) ?? [])];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    out.push(current);
    queue.push(...(byParent.get(current.id) ?? []));
  }
  return out;
}

function validateTagIds(db: Db, userId: string, tagIds: string[]): boolean {
  if (tagIds.length === 0) return true;
  const unique = Array.from(new Set(tagIds));
  const placeholders = unique.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT id FROM tags WHERE user_id = ? AND id IN (${placeholders})`)
    .all(userId, ...unique) as Array<{ id: string }>;
  return rows.length === unique.length;
}

function replaceTaskTags(db: Db, userId: string, taskId: string, tagIds: string[]): void {
  // 先确认任务属于当前用户，避免跨用户写入关联。
  const owner = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(taskId, userId);
  if (!owner) return;
  db.prepare('DELETE FROM task_tags WHERE task_id = ?').run(taskId);
  const insert = db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)');
  for (const tagId of new Set(tagIds)) insert.run(taskId, tagId);
}

function copyTaskTags(db: Db, sourceTaskId: string, targetTaskId: string): void {
  db.prepare(
    `INSERT OR IGNORE INTO task_tags (task_id, tag_id)
     SELECT ?, tag_id FROM task_tags WHERE task_id = ?`,
  ).run(targetTaskId, sourceTaskId);
}

function insertTaskRow(
  db: Db,
  input: {
    userId: string;
    id?: string;
    seriesId?: string | null;
    occurrenceKey?: string | null;
    listId: string | null;
    title: string;
    notes: string;
    status: TaskStatus;
    priority: TaskPriority;
    dueDate: string | null;
    dueTime: string | null;
    reminderOffsetMinutes: number | null;
    recurrenceRule: string | null;
    parentId: string | null;
    sortOrder: number;
    sensitivity: Sensitivity;
    completedAt?: string | null;
    createdAt: string;
    updatedAt: string;
  },
): TaskRow {
  const id = input.id ?? `task_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO tasks (
       id, user_id, series_id, occurrence_key, list_id, title, notes, status, priority,
       due_date, due_time, reminder_offset_minutes, recurrence_rule, parent_id, sort_order,
       sensitivity, deleted_at, completed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
  ).run(
    id,
    input.userId,
    input.seriesId ?? null,
    input.occurrenceKey ?? null,
    input.listId,
    input.title,
    input.notes,
    input.status,
    input.priority,
    input.dueDate,
    input.dueTime,
    input.reminderOffsetMinutes,
    input.recurrenceRule,
    input.parentId,
    input.sortOrder,
    input.sensitivity,
    input.completedAt ?? null,
    input.createdAt,
    input.updatedAt,
  );
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
  if (!row) throw new Error('任务创建失败');
  return row;
}

function nextSortOrder(db: Db, userId: string, parentId: string | null): number {
  const row =
    parentId === null
      ? (db
          .prepare(
            'SELECT COALESCE(MAX(sort_order), -1) AS max FROM tasks WHERE user_id = ? AND parent_id IS NULL',
          )
          .get(userId) as { max: number })
      : (db
          .prepare(
            'SELECT COALESCE(MAX(sort_order), -1) AS max FROM tasks WHERE user_id = ? AND parent_id = ?',
          )
          .get(userId, parentId) as { max: number });
  return row.max + 1;
}

function wouldCreateCycle(db: Db, userId: string, taskId: string, newParentId: string): boolean {
  let cursor: string | null = newParentId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === taskId) return true;
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    const row = db
      .prepare('SELECT parent_id FROM tasks WHERE id = ? AND user_id = ?')
      .get(cursor, userId) as { parent_id: string | null } | undefined;
    cursor = row?.parent_id ?? null;
  }
  return false;
}

function validateParent(
  db: Db,
  userId: string,
  parentId: string | null | undefined,
  taskId: string | null,
  reply: FastifyReply,
): boolean {
  if (parentId === undefined || parentId === null) return true;
  const parent = getTaskRowById(db, userId, parentId);
  if (!parent) {
    sendError(reply, 400, 'PARENT_NOT_FOUND', '父任务不存在');
    return false;
  }
  if (taskId && (parentId === taskId || wouldCreateCycle(db, userId, taskId, parentId))) {
    sendError(reply, 400, 'PARENT_CYCLE', '不能将任务移动到自身或其后代下');
    return false;
  }
  return true;
}

function parseStatusFilter(raw: string | undefined): TaskStatus[] | null {
  const allowed: TaskStatus[] = ['todo', 'doing', 'done', 'archived'];
  if (!raw || raw.trim() === '') return ['todo', 'doing', 'done'];
  if (raw.trim().toLowerCase() === 'all') return allowed;
  const parts = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return ['todo', 'doing', 'done'];
  if (parts.some((part) => !allowed.includes(part as TaskStatus))) return null;
  return Array.from(new Set(parts)) as TaskStatus[];
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function completionMessage(code: string): { message: string; status: number } {
  switch (code) {
    case 'NO_COMPLETION':
      return { status: 404, message: '该任务没有可撤销的完成记录' };
    case 'UNDO_EXPIRED':
      return { status: 409, message: '撤销窗口已过期（完成超过 8 秒）' };
    case 'UNDO_CONFLICT':
      return { status: 409, message: '下一实例已被修改，无法撤销完成' };
    default:
      return { status: 400, message: '无法撤销完成' };
  }
}

export function registerTaskRoutes(
  app: FastifyInstance,
  { db, config }: { db: Db; config: AppConfig },
): void {
  // ---------- Today ----------
  app.get('/api/today', async (request, reply) => {
    const userId = currentUserId(request);
    const parsed = TodayQuery.safeParse(request.query);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数无效');
    }
    const query = parsed.data;
    const date = query.date ?? todayInTimeZone(config.tz);
    const previewLimit = query.limit ?? 3;

    // 任务：今日与逾期（仅顶层任务，按到期日/时间/优先级排序）
    const openRootTasks = db
      .prepare(
        `SELECT * FROM tasks
         WHERE user_id = ? AND deleted_at IS NULL AND parent_id IS NULL
           AND status IN ('todo', 'doing') AND due_date IS NOT NULL AND due_date <= ?
         ORDER BY due_date ASC,
                  CASE WHEN due_time IS NULL THEN 1 ELSE 0 END ASC,
                  due_time ASC,
                  CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END ASC,
                  sort_order ASC, created_at ASC`,
      )
      .all(userId, date) as TaskRow[];
    const todayTasksAll = openRootTasks.filter((row) => row.due_date === date);
    const overdueTasksAll = openRootTasks.filter((row) => row.due_date !== null && row.due_date < date);
    const todayTasks = db
      .prepare(
        `SELECT * FROM tasks
         WHERE user_id = ? AND deleted_at IS NULL AND parent_id IS NULL
           AND due_date = ? AND status IN ('todo', 'doing', 'done')`,
      )
      .all(userId, date) as TaskRow[];
    const todayCompleted = todayTasks.filter((row) => row.status === 'done').length;
    const openAll = db
      .prepare(
        `SELECT COUNT(*) AS count FROM tasks
         WHERE user_id = ? AND deleted_at IS NULL AND status IN ('todo', 'doing')`,
      )
      .get(userId) as { count: number };

    const maskTask = (row: TaskRow): Record<string, unknown> =>
      row.sensitivity === 'private'
        ? {
            id: row.id,
            title: '私密任务',
            masked: true,
            sensitivity: 'private',
            status: row.status,
            priority: row.priority,
            dueDate: row.due_date,
            dueTime: row.due_time,
            listId: row.list_id,
            updatedAt: row.updated_at,
          }
        : {
            id: row.id,
            title: row.title,
            masked: false,
            sensitivity: 'normal',
            status: row.status,
            priority: row.priority,
            dueDate: row.due_date,
            dueTime: row.due_time,
            listId: row.list_id,
            updatedAt: row.updated_at,
          };

    // 订阅续费：未来 N 天（各订阅 remind_days_before）或已到期未续费
    const renewalRows = db
      .prepare(
        `SELECT * FROM subscriptions
         WHERE user_id = ? AND deleted_at IS NULL AND status = 'active'
           AND next_renewal_date IS NOT NULL
           AND julianday(next_renewal_date) - julianday(?) <= remind_days_before
         ORDER BY next_renewal_date ASC, created_at ASC`,
      )
      .all(userId, date) as Array<{
      id: string;
      name: string;
      category: string;
      amount_minor: number;
      currency: string;
      billing_cycle: string;
      next_renewal_date: string;
      auto_renew: number;
      status: string;
      sensitivity: Sensitivity;
      updated_at: string;
    }>;
    const renewalItems = renewalRows.slice(0, previewLimit).map((row) =>
      row.sensitivity === 'private'
        ? {
            id: row.id,
            masked: true,
            name: '私密订阅',
            sensitivity: 'private',
            nextRenewalDate: row.next_renewal_date,
          }
        : {
            id: row.id,
            masked: false,
            name: row.name,
            sensitivity: 'normal',
            category: row.category,
            amountMinor: row.amount_minor,
            currency: row.currency,
            billingCycle: row.billing_cycle,
            nextRenewalDate: row.next_renewal_date,
            autoRenew: row.auto_renew === 1,
            updatedAt: row.updated_at,
          },
    );

    // 最近文件
    const fileRows = db
      .prepare(
        `SELECT * FROM files
         WHERE user_id = ? AND deleted_at IS NULL
         ORDER BY updated_at DESC, created_at DESC`,
      )
      .all(userId) as Array<{
      id: string;
      original_name: string;
      mime_type: string;
      size_bytes: number;
      folder_id: string | null;
      sensitivity: Sensitivity;
      is_favorite: number;
      updated_at: string;
    }>;
    const fileItems = fileRows.slice(0, previewLimit).map((row) =>
      row.sensitivity === 'private'
        ? {
            id: row.id,
            masked: true,
            name: '私密文件',
            sensitivity: 'private',
            updatedAt: row.updated_at,
          }
        : {
            id: row.id,
            masked: false,
            name: row.original_name,
            sensitivity: 'normal',
            mimeType: row.mime_type,
            sizeBytes: row.size_bytes,
            folderId: row.folder_id,
            isFavorite: row.is_favorite === 1,
            updatedAt: row.updated_at,
          },
    );

    const activeSubscriptions = db
      .prepare(
        `SELECT COUNT(*) AS count FROM subscriptions
         WHERE user_id = ? AND deleted_at IS NULL AND status = 'active'`,
      )
      .get(userId) as { count: number };
    const filesCount = db
      .prepare('SELECT COUNT(*) AS count FROM files WHERE user_id = ? AND deleted_at IS NULL')
      .get(userId) as { count: number };

    const todayTotal = todayTasks.length;
    const completionRate =
      todayTotal > 0 ? Math.round((todayCompleted / todayTotal) * 100) : 0;

    return reply.send({
      date,
      timezone: config.tz,
      quickAdd: { defaultListId: DEFAULT_LIST_ID },
      tasks: {
        items: openRootTasks.slice(0, previewLimit).map(maskTask),
        total: openRootTasks.length,
        previewLimit,
        todayCount: todayTasksAll.length,
        overdueCount: overdueTasksAll.length,
      },
      renewals: {
        items: renewalItems,
        total: renewalRows.length,
        previewLimit,
      },
      files: {
        items: fileItems,
        total: fileRows.length,
        previewLimit,
      },
      stats: {
        openTasks: openAll.count,
        todayTotal,
        todayCompleted,
        overdue: overdueTasksAll.length,
        completionRate,
        activeSubscriptions: activeSubscriptions.count,
        filesCount: filesCount.count,
      },
    });
  });

  // ---------- Tasks ----------
  app.get('/api/tasks', async (request, reply) => {
    const userId = currentUserId(request);
    const parsed = ListTasksQuery.safeParse(request.query);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数无效');
    }
    const query = parsed.data;
    const statuses = parseStatusFilter(query.status);
    if (!statuses) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'status 取值无效');
    }
    if (query.listId && !getListRow(db, userId, query.listId)) {
      return sendError(reply, 404, 'LIST_NOT_FOUND', '清单不存在');
    }
    if (query.tagId && !getTagRow(db, userId, query.tagId)) {
      return sendError(reply, 404, 'TAG_NOT_FOUND', '标签不存在');
    }
    if (query.dueFrom && !isValidDateString(query.dueFrom)) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'dueFrom 日期无效');
    }
    if (query.dueTo && !isValidDateString(query.dueTo)) {
      return sendError(reply, 400, 'VALIDATION_ERROR', 'dueTo 日期无效');
    }

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? query.page_size ?? 50;
    const where: string[] = ['t.user_id = ?', 't.deleted_at IS NULL'];
    const params: unknown[] = [userId];
    where.push(`t.status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);

    if (query.listId) {
      where.push('t.list_id = ?');
      params.push(query.listId);
    }
    if (query.tagId) {
      where.push('EXISTS (SELECT 1 FROM task_tags tt WHERE tt.task_id = t.id AND tt.tag_id = ?)');
      params.push(query.tagId);
    }
    if (query.parentId !== undefined && query.parentId !== '') {
      if (query.parentId === 'root' || query.parentId === 'none') {
        where.push('t.parent_id IS NULL');
      } else {
        where.push('t.parent_id = ?');
        params.push(query.parentId);
      }
    }
    if (query.search && query.search.trim()) {
      const pattern = `%${escapeLike(query.search.trim())}%`;
      where.push("(t.title LIKE ? ESCAPE '\\' OR t.notes LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern);
    }
    if (query.dueFrom) {
      where.push('t.due_date IS NOT NULL AND t.due_date >= ?');
      params.push(query.dueFrom);
    }
    if (query.dueTo) {
      where.push('t.due_date IS NOT NULL AND t.due_date <= ?');
      params.push(query.dueTo);
    }

    const whereSql = where.join(' AND ');
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS count FROM tasks t WHERE ${whereSql}`)
      .get(...params) as { count: number };

    const rows = db
      .prepare(
        `SELECT t.* FROM tasks t
         WHERE ${whereSql}
         ORDER BY t.sort_order ASC,
                  CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END ASC,
                  CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC,
                  t.due_date ASC,
                  t.created_at ASC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as TaskRow[];

    const tagsByTask = loadTagsByTask(db, userId);
    const counts = loadSubtaskCounts(db, userId);
    return reply.send({
      items: rows.map((row) => taskRowToDto(row, tagsByTask, counts)),
      total: totalRow.count,
      page,
      pageSize,
      hasMore: page * pageSize < totalRow.count,
    });
  });

  app.post('/api/tasks', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(CreateTaskBody, request.body, reply);
    if (!body) return;

    if (body.tagIds && !validateTagIds(db, userId, body.tagIds)) {
      return sendError(reply, 400, 'TAG_NOT_FOUND', '标签不存在');
    }
    if (!validateParent(db, userId, body.parentId, null, reply)) return;

    let listId: string | null = DEFAULT_LIST_ID;
    if (body.listId !== undefined) {
      if (body.listId === null) {
        listId = DEFAULT_LIST_ID;
      } else if (!getListRow(db, userId, body.listId)) {
        return sendError(reply, 400, 'LIST_NOT_FOUND', '清单不存在');
      } else {
        listId = body.listId;
      }
    }
    if (body.parentId && body.listId === undefined) {
      const parent = getTaskRowById(db, userId, body.parentId);
      if (parent) listId = parent.list_id;
    }

    const now = nowIso();
    const parentId = body.parentId ?? null;
    const sortOrder = body.sortOrder ?? nextSortOrder(db, userId, parentId);
    const create = db.transaction(() => {
      const created = insertTaskRow(db, {
        userId,
        listId,
        title: body.title,
        notes: body.notes ?? '',
        status: body.status ?? 'todo',
        priority: body.priority ?? 'medium',
        dueDate: body.dueDate ?? null,
        dueTime: body.dueTime ?? null,
        reminderOffsetMinutes: body.reminderOffsetMinutes ?? null,
        recurrenceRule: body.recurrenceRule ?? null,
        parentId,
        sortOrder,
        sensitivity: body.sensitivity ?? getDefaultSensitivity(db),
        createdAt: now,
        updatedAt: now,
      });
      if (body.tagIds) replaceTaskTags(db, userId, created.id, body.tagIds);
      if (body.subtasks) {
        let index = 0;
        for (const title of body.subtasks) {
          insertTaskRow(db, {
            userId,
            listId,
            title,
            notes: '',
            status: 'todo',
            priority: 'medium',
            dueDate: null,
            dueTime: null,
            reminderOffsetMinutes: null,
            recurrenceRule: null,
            parentId: created.id,
            sortOrder: index,
            sensitivity: created.sensitivity,
            createdAt: now,
            updatedAt: now,
          });
          index += 1;
        }
      }
      return created;
    });
    const created = create();
    const detail = getTaskDetail(db, userId, created.id);
    return reply.code(201).send(detail);
  });

  app.get('/api/tasks/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const detail = getTaskDetail(db, userId, id);
    if (!detail) return sendError(reply, 404, 'TASK_NOT_FOUND', '任务不存在');
    return reply.send(detail);
  });

  app.patch('/api/tasks/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getTaskRowById(db, userId, id);
    if (!existing) return sendError(reply, 404, 'TASK_NOT_FOUND', '任务不存在');
    const body = parseBody(UpdateTaskBody, request.body, reply);
    if (!body) return;
    if (Object.keys(body).length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }

    if (body.tagIds && !validateTagIds(db, userId, body.tagIds)) {
      return sendError(reply, 400, 'TAG_NOT_FOUND', '标签不存在');
    }
    if (body.parentId !== undefined && !validateParent(db, userId, body.parentId, id, reply)) return;
    if (body.listId !== undefined && body.listId !== null) {
      if (!getListRow(db, userId, body.listId)) {
        return sendError(reply, 400, 'LIST_NOT_FOUND', '清单不存在');
      }
    }
    const updatedAt = nowIso();
    const sets: string[] = [];
    const values: unknown[] = [];
    const addSet = (column: string, value: unknown) => {
      sets.push(`${column} = ?`);
      values.push(value);
    };
    if (body.title !== undefined) addSet('title', body.title);
    if (body.notes !== undefined) addSet('notes', body.notes);
    if (body.listId !== undefined) addSet('list_id', body.listId ?? DEFAULT_LIST_ID);
    if (body.status !== undefined) {
      addSet('status', body.status);
      if (body.status === 'todo' || body.status === 'doing') addSet('completed_at', null);
    }
    if (body.priority !== undefined) addSet('priority', body.priority);
    if (body.dueDate !== undefined) addSet('due_date', body.dueDate);
    if (body.dueTime !== undefined) addSet('due_time', body.dueTime);
    if (body.reminderOffsetMinutes !== undefined) {
      addSet('reminder_offset_minutes', body.reminderOffsetMinutes);
    }
    if (body.recurrenceRule !== undefined) addSet('recurrence_rule', body.recurrenceRule);
    if (body.parentId !== undefined) addSet('parent_id', body.parentId);
    if (body.sensitivity !== undefined) addSet('sensitivity', body.sensitivity);
    if (body.sortOrder !== undefined) addSet('sort_order', body.sortOrder);
    addSet('updated_at', updatedAt);

    const update = db.transaction(() => {
      db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
        ...values,
        id,
        userId,
      );
      if (body.tagIds) {
        db.prepare('DELETE FROM task_tags WHERE task_id = ?').run(id);
        const insert = db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)');
        for (const tagId of new Set(body.tagIds)) insert.run(id, tagId);
      }
    });
    update();
    const detail = getTaskDetail(db, userId, id);
    return reply.send(detail);
  });

  app.delete('/api/tasks/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getTaskRowById(db, userId, id);
    if (!existing) return sendError(reply, 404, 'TASK_NOT_FOUND', '任务不存在');
    const now = nowIso();
    const remove = db.transaction(() => {
      const descendants = collectDescendants(db, userId, id);
      const stmt = db.prepare(
        'UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
      );
      for (const child of descendants) stmt.run(now, now, child.id, userId);
      stmt.run(now, now, id, userId);
    });
    remove();
    return reply.code(204).send();
  });

  app.post('/api/tasks/:id/complete', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const task = getTaskRowById(db, userId, id);
    if (!task) return sendError(reply, 404, 'TASK_NOT_FOUND', '任务不存在');
    if (task.status === 'done') {
      return sendError(reply, 409, 'TASK_ALREADY_DONE', '任务已经完成');
    }

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const run = db.transaction(() => {
      const descendants = collectDescendants(db, userId, id);
      const unfinished = descendants.filter(
        (child) => child.status === 'todo' || child.status === 'doing',
      );
      const snapshot: CompletionSnapshot = {
        task: restorable(task),
        descendants: unfinished.map(restorable),
        generated: null,
      };

      for (const child of unfinished) {
        db.prepare(
          "UPDATE tasks SET status = 'archived', updated_at = ? WHERE id = ? AND user_id = ?",
        ).run(now, child.id, userId);
      }
      db.prepare(
        "UPDATE tasks SET status = 'done', completed_at = ?, updated_at = ? WHERE id = ? AND user_id = ?",
      ).run(now, now, id, userId);

      let generatedTaskId: string | null = null;
      if (task.recurrence_rule) {
        const baseDate = task.due_date ?? todayInTimeZone(config.tz, new Date(nowMs));
        const seriesId = task.series_id ?? `series_${crypto.randomUUID()}`;
        let anchorDate = baseDate;
        if (task.series_id) {
          const first = db
            .prepare(
              `SELECT due_date FROM tasks
               WHERE user_id = ? AND series_id = ? AND due_date IS NOT NULL
               ORDER BY occurrence_key ASC, created_at ASC LIMIT 1`,
            )
            .get(userId, task.series_id) as { due_date: string } | undefined;
          if (first?.due_date && isValidDateString(first.due_date)) anchorDate = first.due_date;
        }
        db.prepare(
          `UPDATE tasks
           SET series_id = ?, occurrence_key = COALESCE(occurrence_key, ?), updated_at = ?
           WHERE id = ? AND user_id = ?`,
        ).run(seriesId, baseDate, now, id, userId);

        const nextDate = nextOccurrence(task.recurrence_rule, baseDate, anchorDate);
        const generated = insertTaskRow(db, {
          userId,
          seriesId,
          occurrenceKey: nextDate,
          listId: task.list_id,
          title: task.title,
          notes: task.notes,
          status: 'todo',
          priority: task.priority,
          dueDate: nextDate,
          dueTime: task.due_time,
          reminderOffsetMinutes: task.reminder_offset_minutes,
          recurrenceRule: task.recurrence_rule,
          parentId: task.parent_id,
          sortOrder: task.sort_order,
          sensitivity: task.sensitivity,
          createdAt: now,
          updatedAt: now,
        });
        copyTaskTags(db, task.id, generated.id);
        generatedTaskId = generated.id;

        // 复制未删除子任务树：状态重置为 todo，日期保留相对偏移。
        const idMap = new Map<string, string>([[task.id, generated.id]]);
        const generatedChildren: TaskRow[] = [];
        for (const child of descendants) {
          const parentId = child.parent_id ? idMap.get(child.parent_id) : undefined;
          if (!parentId) continue;
          let newDueDate: string | null = null;
          if (child.due_date) {
            const offset = diffDays(baseDate, child.due_date);
            newDueDate = addDays(nextDate, offset);
          }
          const copied = insertTaskRow(db, {
            userId,
            seriesId: null,
            occurrenceKey: null,
            listId: child.list_id,
            title: child.title,
            notes: child.notes,
            status: 'todo',
            priority: child.priority,
            dueDate: newDueDate,
            dueTime: child.due_time,
            reminderOffsetMinutes: child.reminder_offset_minutes,
            recurrenceRule: child.recurrence_rule,
            parentId,
            sortOrder: child.sort_order,
            sensitivity: child.sensitivity,
            createdAt: now,
            updatedAt: now,
          });
          copyTaskTags(db, child.id, copied.id);
          idMap.set(child.id, copied.id);
          generatedChildren.push(copied);
        }
        snapshot.generated = {
          task: restorable(generated),
          descendants: generatedChildren.map(restorable),
        };
      }

      const completionId = `tc_${crypto.randomUUID()}`;
      const undoExpiresAt = new Date(nowMs + UNDO_WINDOW_MS).toISOString();
      db.prepare(
        `INSERT INTO task_completions
           (id, task_id, completed_at, previous_state_json, generated_task_id, undo_expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(completionId, id, now, JSON.stringify(snapshot), generatedTaskId, undoExpiresAt);

      return { completionId, undoExpiresAt, generatedTaskId };
    });

    const result = run();
    const taskDetail = getTaskDetail(db, userId, id);
    const generatedDetail = result.generatedTaskId
      ? getTaskDetail(db, userId, result.generatedTaskId)
      : null;
    return reply.code(200).send({
      task: taskDetail,
      generatedTask: generatedDetail,
      completion: {
        id: result.completionId,
        undoExpiresAt: result.undoExpiresAt,
      },
    });
  });

  app.post('/api/tasks/:id/undo-complete', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const taskRow = getTaskRowById(db, userId, id);
    if (!taskRow) return sendError(reply, 404, 'TASK_NOT_FOUND', '任务不存在');

    const nowMs = Date.now();
    const run = db.transaction(():
      | { ok: true }
      | { ok: false; code: 'NO_COMPLETION' | 'UNDO_EXPIRED' | 'UNDO_CONFLICT' } => {
      const completion = db
        .prepare(
          'SELECT * FROM task_completions WHERE task_id = ? ORDER BY completed_at DESC LIMIT 1',
        )
        .get(id) as CompletionRow | undefined;
      if (!completion) return { ok: false, code: 'NO_COMPLETION' };

      const expires = Date.parse(completion.undo_expires_at);
      if (!Number.isFinite(expires) || nowMs > expires) {
        return { ok: false, code: 'UNDO_EXPIRED' };
      }
      let snapshot: CompletionSnapshot;
      try {
        snapshot = JSON.parse(completion.previous_state_json) as CompletionSnapshot;
      } catch {
        return { ok: false, code: 'NO_COMPLETION' };
      }

      if (snapshot.generated) {
        const generated = snapshot.generated;
        const currentRoot = db
          .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
          .get(generated.task.id, userId) as TaskRow | undefined;
        if (!currentRoot || currentRoot.deleted_at) return { ok: false, code: 'UNDO_CONFLICT' };

        const matches = (expected: RestorableTask): boolean => {
          const current = db
            .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
            .get(expected.id, userId) as TaskRow | undefined;
          if (!current || current.deleted_at) return false;
          const comparable = restorable(current);
          for (const column of RESTORE_COLUMNS) {
            if (comparable[column] !== expected[column]) return false;
          }
          return true;
        };
        if (!matches(generated.task)) return { ok: false, code: 'UNDO_CONFLICT' };
        for (const child of generated.descendants) {
          if (!matches(child)) return { ok: false, code: 'UNDO_CONFLICT' };
        }
        const knownIds = new Set<string>([
          generated.task.id,
          ...generated.descendants.map((child) => child.id),
        ]);
        const currentDescendants = collectDescendants(db, userId, generated.task.id);
        if (currentDescendants.some((child) => !knownIds.has(child.id))) {
          return { ok: false, code: 'UNDO_CONFLICT' };
        }

        // 移除生成的下一实例树（子节点优先）
        const deleteStmt = db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?');
        for (let index = generated.descendants.length - 1; index >= 0; index -= 1) {
          const child = generated.descendants[index];
          if (child) deleteStmt.run(child.id, userId);
        }
        deleteStmt.run(generated.task.id, userId);
      }

      const restoreTask = (target: RestorableTask): void => {
        const columnsSql = RESTORE_COLUMNS.map((column) => `${column} = ?`).join(', ');
        const values = RESTORE_COLUMNS.map((column) => target[column]);
        db.prepare(`UPDATE tasks SET ${columnsSql} WHERE id = ? AND user_id = ?`).run(
          ...values,
          target.id,
          userId,
        );
      };
      restoreTask(snapshot.task);
      for (const child of snapshot.descendants) restoreTask(child);
      db.prepare('DELETE FROM task_completions WHERE id = ?').run(completion.id);
      return { ok: true };
    });

    const result = run();
    if (!result.ok) {
      const info = completionMessage(result.code);
      return sendError(reply, info.status, result.code, info.message);
    }
    const detail = getTaskDetail(db, userId, id);
    return reply.send({ task: detail });
  });

  app.post('/api/tasks/:id/reorder', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getTaskRowById(db, userId, id);
    if (!existing) return sendError(reply, 404, 'TASK_NOT_FOUND', '任务不存在');
    const body = parseBody(ReorderBody, request.body, reply);
    if (!body) return;
    if (body.parentId !== undefined && !validateParent(db, userId, body.parentId, id, reply)) return;
    const sets = ['sort_order = ?', 'updated_at = ?'];
    const values: unknown[] = [body.sortOrder, nowIso()];
    if (body.parentId !== undefined) {
      sets.push('parent_id = ?');
      values.push(body.parentId);
    }
    db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
      ...values,
      id,
      userId,
    );
    const detail = getTaskDetail(db, userId, id);
    return reply.send(detail);
  });

  // ---------- Lists ----------
  app.get('/api/lists', async (request, reply) => {
    const userId = currentUserId(request);
    const rows = db
      .prepare('SELECT * FROM lists WHERE user_id = ? ORDER BY sort_order ASC, created_at ASC')
      .all(userId) as ListRow[];
    const counts = db
      .prepare(
        `SELECT list_id, COUNT(*) AS total,
                SUM(CASE WHEN status IN ('todo', 'doing') THEN 1 ELSE 0 END) AS open
         FROM tasks
         WHERE user_id = ? AND deleted_at IS NULL AND list_id IS NOT NULL
         GROUP BY list_id`,
      )
      .all(userId) as Array<{ list_id: string; total: number; open: number | null }>;
    const countMap = new Map(counts.map((row) => [row.list_id, row]));
    return reply.send({
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        color: row.color,
        sortOrder: row.sort_order,
        taskCount: countMap.get(row.id)?.total ?? 0,
        openTaskCount: countMap.get(row.id)?.open ?? 0,
        createdAt: row.created_at,
      })),
    });
  });

  app.post('/api/lists', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(CreateListBody, request.body, reply);
    if (!body) return;
    const maxRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max FROM lists WHERE user_id = ?')
      .get(userId) as { max: number };
    const id = `list_${crypto.randomUUID()}`;
    const now = nowIso();
    const sortOrder = body.sortOrder ?? maxRow.max + 1;
    db.prepare(
      'INSERT INTO lists (id, user_id, name, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, userId, body.name, body.color ?? '#4C7DF0', sortOrder, now);
    return reply.code(201).send({
      id,
      name: body.name,
      color: body.color ?? '#4C7DF0',
      sortOrder,
      taskCount: 0,
      openTaskCount: 0,
      createdAt: now,
    });
  });

  app.patch('/api/lists/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getListRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'LIST_NOT_FOUND', '清单不存在');
    const body = parseBody(UpdateListBody, request.body, reply);
    if (!body) return;
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) {
      sets.push('name = ?');
      values.push(body.name);
    }
    if (body.color !== undefined) {
      sets.push('color = ?');
      values.push(body.color);
    }
    if (body.sortOrder !== undefined) {
      sets.push('sort_order = ?');
      values.push(body.sortOrder);
    }
    if (sets.length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }
    db.prepare(`UPDATE lists SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
      ...values,
      id,
      userId,
    );
    const updated = getListRow(db, userId, id);
    if (!updated) return sendError(reply, 404, 'LIST_NOT_FOUND', '清单不存在');
    const counts = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status IN ('todo', 'doing') THEN 1 ELSE 0 END) AS open
         FROM tasks WHERE user_id = ? AND deleted_at IS NULL AND list_id = ?`,
      )
      .get(userId, id) as { total: number; open: number | null };
    return reply.send({
      id: updated.id,
      name: updated.name,
      color: updated.color,
      sortOrder: updated.sort_order,
      taskCount: counts.total,
      openTaskCount: counts.open ?? 0,
      createdAt: updated.created_at,
    });
  });

  app.delete('/api/lists/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getListRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'LIST_NOT_FOUND', '清单不存在');
    if (id === DEFAULT_LIST_ID) {
      return sendError(reply, 400, 'CANNOT_DELETE_INBOX', '收件箱不能删除');
    }
    const run = db.transaction(() => {
      db.prepare('UPDATE tasks SET list_id = ? WHERE user_id = ? AND list_id = ?').run(
        DEFAULT_LIST_ID,
        userId,
        id,
      );
      db.prepare('DELETE FROM lists WHERE id = ? AND user_id = ?').run(id, userId);
    });
    run();
    return reply.code(204).send();
  });

  // ---------- Tags ----------
  app.get('/api/tags', async (request, reply) => {
    const userId = currentUserId(request);
    const rows = db
      .prepare('SELECT * FROM tags WHERE user_id = ? ORDER BY name ASC, created_at ASC')
      .all(userId) as TagRow[];
    const counts = db
      .prepare(
        `SELECT tt.tag_id AS tag_id, COUNT(*) AS count
         FROM task_tags tt
         JOIN tasks t ON t.id = tt.task_id
         WHERE t.user_id = ? AND t.deleted_at IS NULL
         GROUP BY tt.tag_id`,
      )
      .all(userId) as Array<{ tag_id: string; count: number }>;
    const countMap = new Map(counts.map((row) => [row.tag_id, row.count]));
    return reply.send({
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        color: row.color,
        taskCount: countMap.get(row.id) ?? 0,
        createdAt: row.created_at,
      })),
    });
  });

  app.post('/api/tags', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(CreateTagBody, request.body, reply);
    if (!body) return;
    const id = `tag_${crypto.randomUUID()}`;
    const now = nowIso();
    const color = body.color ?? '#4C7DF0';
    db.prepare(
      'INSERT INTO tags (id, user_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, userId, body.name, color, now);
    return reply.code(201).send({ id, name: body.name, color, taskCount: 0, createdAt: now });
  });

  app.patch('/api/tags/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getTagRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'TAG_NOT_FOUND', '标签不存在');
    const body = parseBody(UpdateTagBody, request.body, reply);
    if (!body) return;
    const sets: string[] = [];
    const values: unknown[] = [];
    if (body.name !== undefined) {
      sets.push('name = ?');
      values.push(body.name);
    }
    if (body.color !== undefined) {
      sets.push('color = ?');
      values.push(body.color);
    }
    if (sets.length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }
    db.prepare(`UPDATE tags SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
      ...values,
      id,
      userId,
    );
    const updated = getTagRow(db, userId, id);
    if (!updated) return sendError(reply, 404, 'TAG_NOT_FOUND', '标签不存在');
    const countRow = db
      .prepare(
        `SELECT COUNT(*) AS count FROM task_tags tt
         JOIN tasks t ON t.id = tt.task_id
         WHERE tt.tag_id = ? AND t.user_id = ? AND t.deleted_at IS NULL`,
      )
      .get(id, userId) as { count: number };
    return reply.send({
      id: updated.id,
      name: updated.name,
      color: updated.color,
      taskCount: countRow.count,
      createdAt: updated.created_at,
    });
  });

  app.delete('/api/tags/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getTagRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'TAG_NOT_FOUND', '标签不存在');
    db.prepare('DELETE FROM tags WHERE id = ? AND user_id = ?').run(id, userId);
    return reply.code(204).send();
  });
}
