import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { currentUserId, nowIso, parseBody, sendError } from './http.js';
import { getDefaultSensitivity, getSubscriptionDefaultRemindDays } from './settings.js';
import {
  addMonthsClamped,
  addYearsClamped,
  diffDays,
  isValidDateString,
  parseYMD,
  todayInTimeZone,
} from './time.js';

const UNDO_WINDOW_MS = 8000;
const MAX_AMOUNT_MINOR = 999_999_999_999;

type Currency = 'CNY' | 'USD';
type BillingCycle = 'monthly' | 'quarterly' | 'semiannual' | 'yearly' | 'one_time';
type SubscriptionStatus = 'active' | 'paused' | 'cancelled';
type Sensitivity = 'normal' | 'private';

type SubscriptionRow = {
  id: string;
  user_id: string;
  name: string;
  category: string;
  amount_minor: number;
  currency: Currency;
  billing_cycle: BillingCycle;
  next_renewal_date: string | null;
  auto_renew: number;
  quota: string;
  status: SubscriptionStatus;
  remind_days_before: number;
  account: string;
  notes: string;
  sensitivity: Sensitivity;
  deleted_at: string | null;
  last_renewed_at: string | null;
  created_at: string;
  updated_at: string;
};

type RestorableSubscription = Omit<SubscriptionRow, 'user_id'>;

type RenewalRow = {
  id: string;
  subscription_id: string;
  renewed_at: string;
  previous_state_json: string;
  undo_expires_at: string;
};

type RenewalSnapshot = {
  previous: RestorableSubscription;
  renewed: RestorableSubscription;
};

const ANNUAL_MULTIPLIER: Record<BillingCycle, number> = {
  monthly: 12,
  quarterly: 4,
  semiannual: 2,
  yearly: 1,
  one_time: 0,
};

const RESTORE_COLUMNS = [
  'name',
  'category',
  'amount_minor',
  'currency',
  'billing_cycle',
  'next_renewal_date',
  'auto_renew',
  'quota',
  'status',
  'remind_days_before',
  'account',
  'notes',
  'sensitivity',
  'deleted_at',
  'last_renewed_at',
  'created_at',
  'updated_at',
] as const satisfies ReadonlyArray<keyof RestorableSubscription>;

const DATE_MESSAGE = '日期格式无效（应为 YYYY-MM-DD）';
const dateString = z.string().refine((value) => isValidDateString(value), DATE_MESSAGE);

function amountStringSchema() {
  return z
    .string()
    .trim()
    .superRefine((value, ctx) => {
      if (!value) {
        ctx.addIssue({ code: 'custom', message: '金额格式无效（例：19.99）' });
        return;
      }
      if (value.startsWith('-')) {
        ctx.addIssue({ code: 'custom', message: '金额不能为负数' });
        return;
      }
      const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
      if (!match) {
        ctx.addIssue({ code: 'custom', message: '金额格式无效（例：19.99）' });
        return;
      }
      const decimals = match[2] ?? '';
      if (decimals.length > 2) {
        ctx.addIssue({ code: 'custom', message: '金额最多保留两位小数，超出精度将被拒绝' });
        return;
      }
      const minor = Number(match[1]) * 100 + Number(`${decimals}00`.slice(0, 2));
      if (!Number.isSafeInteger(minor) || minor > MAX_AMOUNT_MINOR) {
        ctx.addIssue({ code: 'custom', message: '金额过大' });
      }
    });
}

function decimalToMinor(value: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const decimals = match[2] ?? '';
  const minor = Number(match[1]) * 100 + Number(`${decimals}00`.slice(0, 2));
  if (!Number.isSafeInteger(minor) || minor > MAX_AMOUNT_MINOR) return null;
  return minor;
}

const CreateSubscriptionBody = z.object({
  name: z.string().trim().min(1, '订阅名称不能为空').max(100, '订阅名称过长'),
  category: z.string().trim().max(50, '分类过长').optional(),
  amount: amountStringSchema().optional(),
  amountMinor: z.number().int('金额必须为整数').min(0, '金额不能为负数').max(MAX_AMOUNT_MINOR, '金额过大').optional(),
  currency: z.enum(['CNY', 'USD'], '仅支持 CNY / USD').optional(),
  billingCycle: z
    .enum(['monthly', 'quarterly', 'semiannual', 'yearly', 'one_time'], '计费周期无效')
    .optional(),
  nextRenewalDate: dateString.nullable().optional(),
  autoRenew: z.boolean().optional(),
  quota: z.string().max(500, '额度文本过长').optional(),
  status: z.enum(['active', 'paused', 'cancelled'], '状态无效').optional(),
  remindDaysBefore: z.number().int('提醒天数必须为整数').min(0).max(365).optional(),
  account: z.string().max(200, '账号过长').optional(),
  notes: z.string().max(2000, '备注过长').optional(),
  sensitivity: z.enum(['normal', 'private']).optional(),
});

const UpdateSubscriptionBody = z.object({
  name: z.string().trim().min(1, '订阅名称不能为空').max(100, '订阅名称过长').optional(),
  category: z.string().trim().max(50, '分类过长').optional(),
  amount: amountStringSchema().optional(),
  amountMinor: z.number().int('金额必须为整数').min(0, '金额不能为负数').max(MAX_AMOUNT_MINOR, '金额过大').optional(),
  currency: z.enum(['CNY', 'USD'], '仅支持 CNY / USD').optional(),
  billingCycle: z
    .enum(['monthly', 'quarterly', 'semiannual', 'yearly', 'one_time'], '计费周期无效')
    .optional(),
  nextRenewalDate: dateString.nullable().optional(),
  autoRenew: z.boolean().optional(),
  quota: z.string().max(500, '额度文本过长').optional(),
  status: z.enum(['active', 'paused', 'cancelled'], '状态无效').optional(),
  remindDaysBefore: z.number().int('提醒天数必须为整数').min(0).max(365).optional(),
  account: z.string().max(200, '账号过长').optional(),
  notes: z.string().max(2000, '备注过长').optional(),
  sensitivity: z.enum(['normal', 'private']).optional(),
});

const ListSubscriptionsQuery = z.object({
  status: z.enum(['active', 'paused', 'cancelled']).optional(),
  currency: z.enum(['CNY', 'USD']).optional(),
  category: z.string().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  page_size: z.coerce.number().int().min(1).max(200).optional(),
});

function getSubscriptionRow(
  db: Db,
  userId: string,
  id: string,
  includeDeleted = false,
): SubscriptionRow | undefined {
  const sql = includeDeleted
    ? 'SELECT * FROM subscriptions WHERE id = ? AND user_id = ?'
    : 'SELECT * FROM subscriptions WHERE id = ? AND user_id = ? AND deleted_at IS NULL';
  return db.prepare(sql).get(id, userId) as SubscriptionRow | undefined;
}

function restorable(row: SubscriptionRow): RestorableSubscription {
  const { user_id: userId, ...rest } = row;
  void userId;
  return rest;
}

function annualMinorFor(row: Pick<SubscriptionRow, 'amount_minor' | 'billing_cycle'>): number {
  return row.amount_minor * ANNUAL_MULTIPLIER[row.billing_cycle];
}

function monthlyMinorFor(annualMinor: number): number {
  return Math.round(annualMinor / 12);
}

function toSubscriptionDto(row: SubscriptionRow, today: string) {
  const annualMinor = annualMinorFor(row);
  const monthlyMinor = monthlyMinorFor(annualMinor);
  const daysUntilRenewal = row.next_renewal_date
    ? diffDays(today, row.next_renewal_date)
    : null;
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    amountMinor: row.amount_minor,
    currency: row.currency,
    billingCycle: row.billing_cycle,
    nextRenewalDate: row.next_renewal_date,
    autoRenew: row.auto_renew === 1,
    quota: row.quota,
    status: row.status,
    remindDaysBefore: row.remind_days_before,
    account: row.account,
    notes: row.notes,
    sensitivity: row.sensitivity,
    deletedAt: row.deleted_at,
    lastRenewedAt: row.last_renewed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    annualMinor,
    monthlyMinor,
    daysUntilRenewal,
  };
}

function buildSummary(rows: SubscriptionRow[]) {
  const summary = {
    CNY: { monthlyMinor: 0, annualMinor: 0, activeCount: 0 },
    USD: { monthlyMinor: 0, annualMinor: 0, activeCount: 0 },
  };
  for (const row of rows) {
    if (row.deleted_at || row.status !== 'active') continue;
    const bucket = summary[row.currency];
    bucket.annualMinor += annualMinorFor(row);
    bucket.activeCount += 1;
  }
  summary.CNY.monthlyMinor = monthlyMinorFor(summary.CNY.annualMinor);
  summary.USD.monthlyMinor = monthlyMinorFor(summary.USD.annualMinor);
  return summary;
}

function resolveAmountInput(
  amount: string | undefined,
  amountMinor: number | undefined,
  required: boolean,
  reply: FastifyReply,
): { ok: true; value: number | undefined } | { ok: false } {
  let fromString: number | undefined;
  if (amount !== undefined) {
    const parsed = decimalToMinor(amount);
    if (parsed === null) {
      sendError(reply, 400, 'VALIDATION_ERROR', '金额格式无效或超出精度');
      return { ok: false };
    }
    fromString = parsed;
  }
  if (amountMinor !== undefined && fromString !== undefined && amountMinor !== fromString) {
    sendError(reply, 400, 'AMOUNT_MISMATCH', 'amount 与 amountMinor 不一致');
    return { ok: false };
  }
  const value = amountMinor ?? fromString;
  if (value === undefined && required) {
    sendError(reply, 400, 'VALIDATION_ERROR', '请填写金额');
    return { ok: false };
  }
  return { ok: true, value };
}

function advanceRenewalDate(row: SubscriptionRow, baseDate: string): string {
  const { day } = parseYMD(baseDate);
  switch (row.billing_cycle) {
    case 'monthly':
      return addMonthsClamped(baseDate, 1, day);
    case 'quarterly':
      return addMonthsClamped(baseDate, 3, day);
    case 'semiannual':
      return addMonthsClamped(baseDate, 6, day);
    case 'yearly':
      return addYearsClamped(baseDate, 1, day);
    case 'one_time':
      return baseDate;
  }
}

function renewalErrorInfo(code: string): { status: number; message: string } {
  switch (code) {
    case 'NO_RENEWAL':
      return { status: 404, message: '该订阅没有可撤销的续费记录' };
    case 'UNDO_EXPIRED':
      return { status: 409, message: '撤销窗口已过期（续费超过 8 秒）' };
    case 'UNDO_CONFLICT':
      return { status: 409, message: '订阅在续费后已被修改，无法撤销续费' };
    default:
      return { status: 400, message: '无法撤销续费' };
  }
}

export function registerSubscriptionRoutes(
  app: FastifyInstance,
  { db, config }: { db: Db; config: AppConfig },
): void {
  const today = (): string => todayInTimeZone(config.tz);

  app.get('/api/subscriptions', async (request, reply) => {
    const userId = currentUserId(request);
    const parsed = ListSubscriptionsQuery.safeParse(request.query);
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message ?? '参数无效');
    }
    const query = parsed.data;
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? query.page_size ?? 100;

    const allRows = db
      .prepare('SELECT * FROM subscriptions WHERE user_id = ? AND deleted_at IS NULL')
      .all(userId) as SubscriptionRow[];

    const where: string[] = ['user_id = ?', 'deleted_at IS NULL'];
    const params: unknown[] = [userId];
    if (query.status) {
      where.push('status = ?');
      params.push(query.status);
    }
    if (query.currency) {
      where.push('currency = ?');
      params.push(query.currency);
    }
    if (query.category) {
      where.push('category = ?');
      params.push(query.category);
    }
    if (query.search && query.search.trim()) {
      const escaped = query.search.trim().replace(/[\\%_]/g, (match) => `\\${match}`);
      const pattern = `%${escaped}%`;
      where.push(
        "(name LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR account LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\')",
      );
      params.push(pattern, pattern, pattern, pattern);
    }
    const whereSql = where.join(' AND ');
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS count FROM subscriptions WHERE ${whereSql}`)
      .get(...params) as { count: number };
    const rows = db
      .prepare(
        `SELECT * FROM subscriptions
         WHERE ${whereSql}
         ORDER BY CASE WHEN next_renewal_date IS NULL THEN 1 ELSE 0 END ASC,
                  next_renewal_date ASC,
                  created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize) as SubscriptionRow[];

    const todayStr = today();
    return reply.send({
      items: rows.map((row) => toSubscriptionDto(row, todayStr)),
      total: totalRow.count,
      page,
      pageSize,
      hasMore: page * pageSize < totalRow.count,
      summary: buildSummary(allRows),
    });
  });

  app.post('/api/subscriptions', async (request, reply) => {
    const userId = currentUserId(request);
    const body = parseBody(CreateSubscriptionBody, request.body, reply);
    if (!body) return;
    const amountResult = resolveAmountInput(body.amount, body.amountMinor, true, reply);
    if (!amountResult.ok) return;
    const amountMinor = amountResult.value ?? 0;

    const id = `sub_${crypto.randomUUID()}`;
    const now = nowIso();
    const category = body.category?.trim() ? body.category.trim() : '其他';
    db.prepare(
      `INSERT INTO subscriptions (
         id, user_id, name, category, amount_minor, currency, billing_cycle,
         next_renewal_date, auto_renew, quota, status, remind_days_before,
         account, notes, sensitivity, deleted_at, last_renewed_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    ).run(
      id,
      userId,
      body.name,
      category,
      amountMinor,
      body.currency ?? 'CNY',
      body.billingCycle ?? 'monthly',
      body.nextRenewalDate ?? null,
      body.autoRenew === undefined ? 1 : body.autoRenew ? 1 : 0,
      body.quota ?? '',
      body.status ?? 'active',
      body.remindDaysBefore ?? getSubscriptionDefaultRemindDays(db),
      body.account ?? '',
      body.notes ?? '',
      body.sensitivity ?? getDefaultSensitivity(db),
      now,
      now,
    );
    const row = getSubscriptionRow(db, userId, id);
    if (!row) return sendError(reply, 500, 'SUBSCRIPTION_INSERT_FAILED', '订阅创建失败');
    return reply.code(201).send(toSubscriptionDto(row, today()));
  });

  app.get('/api/subscriptions/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const row = getSubscriptionRow(db, userId, id);
    if (!row) return sendError(reply, 404, 'SUBSCRIPTION_NOT_FOUND', '订阅不存在');
    return reply.send(toSubscriptionDto(row, today()));
  });

  app.patch('/api/subscriptions/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getSubscriptionRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'SUBSCRIPTION_NOT_FOUND', '订阅不存在');
    const body = parseBody(UpdateSubscriptionBody, request.body, reply);
    if (!body) return;
    if (Object.keys(body).length === 0) {
      return sendError(reply, 400, 'VALIDATION_ERROR', '至少需要提供一个要修改的字段');
    }
    const amountResult = resolveAmountInput(body.amount, body.amountMinor, false, reply);
    if (!amountResult.ok) return;

    const sets: string[] = [];
    const values: unknown[] = [];
    const addSet = (column: string, value: unknown) => {
      sets.push(`${column} = ?`);
      values.push(value);
    };
    if (body.name !== undefined) addSet('name', body.name);
    if (body.category !== undefined) {
      addSet('category', body.category.trim() ? body.category.trim() : '其他');
    }
    if (amountResult.value !== undefined) addSet('amount_minor', amountResult.value);
    if (body.currency !== undefined) addSet('currency', body.currency);
    if (body.billingCycle !== undefined) addSet('billing_cycle', body.billingCycle);
    if (body.nextRenewalDate !== undefined) addSet('next_renewal_date', body.nextRenewalDate);
    if (body.autoRenew !== undefined) addSet('auto_renew', body.autoRenew ? 1 : 0);
    if (body.quota !== undefined) addSet('quota', body.quota);
    if (body.status !== undefined) addSet('status', body.status);
    if (body.remindDaysBefore !== undefined) addSet('remind_days_before', body.remindDaysBefore);
    if (body.account !== undefined) addSet('account', body.account);
    if (body.notes !== undefined) addSet('notes', body.notes);
    if (body.sensitivity !== undefined) addSet('sensitivity', body.sensitivity);
    addSet('updated_at', nowIso());

    db.prepare(`UPDATE subscriptions SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
      ...values,
      id,
      userId,
    );
    const updated = getSubscriptionRow(db, userId, id);
    if (!updated) return sendError(reply, 404, 'SUBSCRIPTION_NOT_FOUND', '订阅不存在');
    return reply.send(toSubscriptionDto(updated, today()));
  });

  app.delete('/api/subscriptions/:id', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getSubscriptionRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'SUBSCRIPTION_NOT_FOUND', '订阅不存在');
    const now = nowIso();
    db.prepare(
      'UPDATE subscriptions SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    ).run(now, now, id, userId);
    return reply.code(204).send();
  });

  app.post('/api/subscriptions/:id/renew', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getSubscriptionRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'SUBSCRIPTION_NOT_FOUND', '订阅不存在');
    if (existing.status !== 'active') {
      return sendError(reply, 409, 'SUBSCRIPTION_NOT_ACTIVE', '暂停或已取消的订阅不能续费');
    }
    if (existing.billing_cycle === 'one_time') {
      return sendError(reply, 400, 'ONE_TIME_NOT_RENEWABLE', '一次性订阅无需续费');
    }

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const todayStr = todayInTimeZone(config.tz, new Date(nowMs));
    const baseDate = existing.next_renewal_date ?? todayStr;
    const nextDate = advanceRenewalDate(existing, baseDate);

    const run = db.transaction(() => {
      const previous = restorable(existing);
      db.prepare(
        'UPDATE subscriptions SET next_renewal_date = ?, last_renewed_at = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      ).run(nextDate, now, now, id, userId);
      const renewedRow = getSubscriptionRow(db, userId, id);
      if (!renewedRow) throw new Error('订阅续费失败');
      const snapshot: RenewalSnapshot = { previous, renewed: restorable(renewedRow) };
      const renewalId = `sr_${crypto.randomUUID()}`;
      const undoExpiresAt = new Date(nowMs + UNDO_WINDOW_MS).toISOString();
      db.prepare(
        `INSERT INTO subscription_renewals
           (id, subscription_id, renewed_at, previous_state_json, undo_expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(renewalId, id, now, JSON.stringify(snapshot), undoExpiresAt);
      return { renewalId, undoExpiresAt, renewedRow };
    });
    const result = run();
    return reply.send({
      subscription: toSubscriptionDto(result.renewedRow, todayStr),
      renewal: { id: result.renewalId, undoExpiresAt: result.undoExpiresAt },
    });
  });

  app.post('/api/subscriptions/:id/undo-renew', async (request, reply) => {
    const userId = currentUserId(request);
    const { id } = request.params as { id: string };
    const existing = getSubscriptionRow(db, userId, id);
    if (!existing) return sendError(reply, 404, 'SUBSCRIPTION_NOT_FOUND', '订阅不存在');

    const nowMs = Date.now();
    const run = db.transaction(():
      | { ok: true; row: SubscriptionRow }
      | { ok: false; code: 'NO_RENEWAL' | 'UNDO_EXPIRED' | 'UNDO_CONFLICT' } => {
      const renewal = db
        .prepare(
          'SELECT * FROM subscription_renewals WHERE subscription_id = ? ORDER BY renewed_at DESC LIMIT 1',
        )
        .get(id) as RenewalRow | undefined;
      if (!renewal) return { ok: false, code: 'NO_RENEWAL' };
      const expires = Date.parse(renewal.undo_expires_at);
      if (!Number.isFinite(expires) || nowMs > expires) {
        return { ok: false, code: 'UNDO_EXPIRED' };
      }
      let snapshot: RenewalSnapshot;
      try {
        snapshot = JSON.parse(renewal.previous_state_json) as RenewalSnapshot;
      } catch {
        return { ok: false, code: 'NO_RENEWAL' };
      }

      const currentRow = getSubscriptionRow(db, userId, id, true);
      if (!currentRow) return { ok: false, code: 'UNDO_CONFLICT' };
      const comparable = restorable(currentRow);
      for (const column of RESTORE_COLUMNS) {
        if (comparable[column] !== snapshot.renewed[column]) {
          return { ok: false, code: 'UNDO_CONFLICT' };
        }
      }

      const columnsSql = RESTORE_COLUMNS.map((column) => `${column} = ?`).join(', ');
      const values = RESTORE_COLUMNS.map((column) => snapshot.previous[column]);
      db.prepare(`UPDATE subscriptions SET ${columnsSql} WHERE id = ? AND user_id = ?`).run(
        ...values,
        id,
        userId,
      );
      db.prepare('DELETE FROM subscription_renewals WHERE id = ?').run(renewal.id);
      const restored = getSubscriptionRow(db, userId, id);
      if (!restored) return { ok: false, code: 'UNDO_CONFLICT' };
      return { ok: true, row: restored };
    });

    const result = run();
    if (!result.ok) {
      const info = renewalErrorInfo(result.code);
      return sendError(reply, info.status, result.code, info.message);
    }
    return reply.send({ subscription: toSubscriptionDto(result.row, today()) });
  });
}
