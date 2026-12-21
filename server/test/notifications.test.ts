import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import {
  runOverdueSummary,
  runSubscriptionRenewalReminders,
  runTaskReminders,
} from '../src/reminders.js';

const TEST_SECRET = 'daydeck-notify-test-secret-0123456789abcdef';
const PASSWORD = 'notify-test-password';

type TestContext = {
  ctx: AppContext;
  config: AppConfig;
  cleanup: () => Promise<void>;
};

type ApiResponse = {
  statusCode: number;
  body: string;
  json: <T = unknown>() => T;
  headers: Record<string, unknown>;
};

type AuthedApp = TestContext & {
  api: (method: string, url: string, payload?: unknown) => Promise<ApiResponse>;
};

type NotificationDto = {
  id: string;
  type: string;
  refId: string | null;
  title: string;
  body: string;
  refTitle: string;
  channel: string;
  status: string;
  error: string | null;
  sentAt: string | null;
  readAt: string | null;
};

type NotificationListDto = {
  items: NotificationDto[];
  unreadCount: number;
  channels: {
    inApp: { label: string; configured: boolean; available: boolean; status: string };
    webPush: { label: string; configured: boolean; available: boolean; status: string };
  };
  serverTime: string;
};

function parseSetCookie(headers: Record<string, unknown>): Record<string, string> {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const out: Record<string, string> = {};
  for (const item of list) {
    const first = item.split(';')[0] ?? '';
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    out[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
  }
  return out;
}

async function createTestApp(): Promise<TestContext> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-notify-'));
  const saved = new Map<string, string | undefined>();
  const overrides: Record<string, string> = {
    NODE_ENV: 'test',
    DATA_DIR: dataDir,
    SESSION_SECRET: TEST_SECRET,
    LOG_LEVEL: 'silent',
    APP_URL: 'http://localhost:8916',
    TZ: 'Asia/Shanghai',
  };
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, process.env[key]);
    process.env[key] = value;
  }
  const config = loadConfig();
  const ctx = await buildApp(config);
  return {
    ctx,
    config,
    cleanup: async () => {
      await ctx.app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

async function createAuthedApp(): Promise<AuthedApp> {
  const t = await createTestApp();
  const me = await t.ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
  const meBody = me.json() as { csrfToken: string };
  const meCookies = parseSetCookie(me.headers as Record<string, unknown>);
  const csrfCookie = `daydeck_csrf=${meCookies.daydeck_csrf}`;
  const setup = await t.ctx.app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: { cookie: csrfCookie, 'x-csrf-token': meBody.csrfToken },
    payload: { password: PASSWORD, displayName: 'Owner' },
  });
  assert.equal(setup.statusCode, 201, setup.body);
  const setupCookies = parseSetCookie(setup.headers as Record<string, unknown>);
  const cookie = `${csrfCookie}; daydeck_session=${setupCookies.daydeck_session}`;
  const api = async (method: string, url: string, payload?: unknown): Promise<ApiResponse> =>
    t.ctx.app.inject({
      method: method as 'GET' | 'POST' | 'PATCH' | 'DELETE',
      url,
      headers: { cookie, 'x-csrf-token': meBody.csrfToken },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
  return { ...t, api };
}

async function withApp(fn: (app: AuthedApp) => Promise<void>): Promise<void> {
  const app = await createAuthedApp();
  try {
    await fn(app);
  } finally {
    await app.cleanup();
  }
}

async function createTask(
  app: AuthedApp,
  payload: Record<string, unknown>,
): Promise<{ id: string; title: string }> {
  const res = await app.api('POST', '/api/tasks', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<{ id: string; title: string }>();
}

async function createSubscription(
  app: AuthedApp,
  payload: Record<string, unknown>,
): Promise<{ id: string; name: string }> {
  const res = await app.api('POST', '/api/subscriptions', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<{ id: string; name: string }>();
}

test('任务提醒：默认时刻/偏移、设置覆盖、状态过滤、幂等与私密脱敏', async () => {
  await withApp(async (app) => {
    const { config } = app;
    const db = app.ctx.db;

    const defaultTask = await createTask(app, {
      title: '默认时刻任务',
      dueDate: '2026-03-15',
    });
    // 默认 09:00 - 15 分钟 = 08:45（Asia/Shanghai）= 00:45Z
    const before = runTaskReminders(db, config, new Date('2026-03-15T00:44:59.000Z'));
    assert.equal(before.created, 0);
    assert.equal(before.evaluated, 0);

    const dueNow = runTaskReminders(db, config, new Date('2026-03-15T00:45:00.000Z'));
    assert.equal(dueNow.created, 1);
    assert.equal(dueNow.evaluated, 1);
    const row = db
      .prepare('SELECT * FROM notification_log WHERE ref_id = ?')
      .get(defaultTask.id) as {
      event_key: string;
      type: string;
      channel: string;
      status: string;
      sent_at: string | null;
      ref_title: string;
      read_at: string | null;
      attempt_count: number;
    };
    assert.equal(row.type, 'task_reminder');
    assert.equal(row.channel, 'in_app');
    assert.equal(row.status, 'sent');
    assert.equal(row.ref_title, '默认时刻任务');
    assert.equal(row.attempt_count, 1);
    assert.equal(row.sent_at, '2026-03-15T00:45:00.000Z');
    assert.equal(row.read_at, null);
    assert.ok(row.event_key.includes(defaultTask.id));

    // 重复轮询不重复创建
    const repeat = runTaskReminders(db, config, new Date('2026-03-15T00:50:00.000Z'));
    assert.equal(repeat.created, 0);
    assert.equal(repeat.evaluated, 1);
    const countForTask = db
      .prepare('SELECT COUNT(*) AS count FROM notification_log WHERE ref_id = ?')
      .get(defaultTask.id) as { count: number };
    assert.equal(countForTask.count, 1);

    // 指定 due_time + 提醒偏移
    const timedTask = await createTask(app, {
      title: '下午会议',
      dueDate: '2026-03-15',
      dueTime: '14:00',
      reminderOffsetMinutes: 30,
    });
    // 13:30 本地 = 05:30Z
    const beforeTimed = runTaskReminders(db, config, new Date('2026-03-15T05:29:59.000Z'));
    assert.equal(beforeTimed.created, 0);
    const atTimed = runTaskReminders(db, config, new Date('2026-03-15T05:30:00.000Z'));
    assert.equal(atTimed.created, 1);
    const timedRow = db
      .prepare('SELECT ref_title FROM notification_log WHERE ref_id = ?')
      .get(timedTask.id) as { ref_title: string } | undefined;
    assert.equal(timedRow?.ref_title, '下午会议');

    // 偏移 0：10:00 本地 = 02:00Z
    const zeroOffset = await createTask(app, {
      title: '准时开始',
      dueDate: '2026-03-15',
      dueTime: '10:00',
      reminderOffsetMinutes: 0,
    });
    assert.equal(
      runTaskReminders(db, config, new Date('2026-03-15T01:59:59.000Z')).created,
      0,
    );
    assert.equal(runTaskReminders(db, config, new Date('2026-03-15T02:00:00.000Z')).created, 1);
    const zeroRow = db
      .prepare('SELECT id FROM notification_log WHERE ref_id = ?')
      .get(zeroOffset.id) as { id: string } | undefined;
    assert.ok(zeroRow);

    // 非 todo / 已完成 / 已删除 / 未来任务不提醒
    await createTask(app, {
      title: '进行中任务',
      dueDate: '2026-03-15',
      dueTime: '11:00',
      reminderOffsetMinutes: 0,
      status: 'doing',
    });
    const doneTask = await createTask(app, {
      title: '已完成任务',
      dueDate: '2026-03-15',
      dueTime: '11:00',
      reminderOffsetMinutes: 0,
    });
    const completeRes = await app.api('POST', `/api/tasks/${doneTask.id}/complete`);
    assert.equal(completeRes.statusCode, 200, completeRes.body);
    const deletedTask = await createTask(app, {
      title: '已删除任务',
      dueDate: '2026-03-15',
      dueTime: '11:00',
      reminderOffsetMinutes: 0,
    });
    const deleteRes = await app.api('DELETE', `/api/tasks/${deletedTask.id}`);
    assert.equal(deleteRes.statusCode, 204);
    await createTask(app, {
      title: '未来任务',
      dueDate: '2026-03-20',
      dueTime: '09:00',
      reminderOffsetMinutes: 0,
    });
    const afterFilters = runTaskReminders(db, config, new Date('2026-03-15T03:00:00.000Z'));
    assert.equal(afterFilters.created, 0);
    const filteredRows = db
      .prepare(
        "SELECT COUNT(*) AS count FROM notification_log WHERE ref_title IN ('进行中任务', '已完成任务', '已删除任务', '未来任务')",
      )
      .get() as { count: number };
    assert.equal(filteredRows.count, 0);

    // 私密任务：日志与接口均只保存脱敏标题
    const privateTask = await createTask(app, {
      title: '私密任务标题',
      dueDate: '2026-03-15',
      dueTime: '16:00',
      reminderOffsetMinutes: 15,
      sensitivity: 'private',
    });
    // 15:45 本地 = 07:45Z
    const privateRun = runTaskReminders(db, config, new Date('2026-03-15T07:45:00.000Z'));
    assert.equal(privateRun.created, 1);
    const privateRow = db
      .prepare('SELECT * FROM notification_log WHERE ref_id = ?')
      .get(privateTask.id) as Record<string, unknown>;
    assert.equal(privateRow.ref_title, '有 1 条提醒');
    assert.ok(!JSON.stringify(privateRow).includes('私密任务标题'));

    // 设置覆盖默认时刻与偏移
    db.prepare("UPDATE settings SET value = ? WHERE key = 'reminder_default_time'").run('"08:00"');
    db.prepare("UPDATE settings SET value = ? WHERE key = 'reminder_default_offset_minutes'").run(
      '20',
    );
    const settingTask = await createTask(app, {
      title: '设置覆盖任务',
      dueDate: '2026-03-16',
    });
    // 2026-03-16 08:00 本地 - 20 分钟 = 07:40 本地 = 2026-03-15T23:40:00Z
    const beforeSetting = runTaskReminders(
      db,
      config,
      new Date('2026-03-15T23:39:59.000Z'),
    );
    assert.equal(beforeSetting.created, 0);
    const atSetting = runTaskReminders(db, config, new Date('2026-03-15T23:40:00.000Z'));
    assert.equal(atSetting.created, 1);
    const settingRow = db
      .prepare('SELECT id FROM notification_log WHERE ref_id = ?')
      .get(settingTask.id) as { id: string } | undefined;
    assert.ok(settingRow);
  });
});

test('订阅续费提醒：窗口、active 过滤、私密脱敏、续费后新事件与通知接口已读', async () => {
  const anon = await createTestApp();
  try {
    const res = await anon.ctx.app.inject({ method: 'GET', url: '/api/notifications' });
    assert.equal(res.statusCode, 401);
  } finally {
    await anon.cleanup();
  }

  await withApp(async (app) => {
    const { config } = app;
    const db = app.ctx.db;
    const normal = await createSubscription(app, {
      name: '云盘会员',
      amount: '30.00',
      billingCycle: 'monthly',
      nextRenewalDate: '2026-03-18',
      remindDaysBefore: 5,
    });
    const privateSub = await createSubscription(app, {
      name: '私密订阅名',
      amount: '88.00',
      sensitivity: 'private',
      billingCycle: 'monthly',
      nextRenewalDate: '2026-03-19',
      remindDaysBefore: 5,
    });
    await createSubscription(app, {
      name: '暂停会员',
      amount: '10.00',
      status: 'paused',
      nextRenewalDate: '2026-03-16',
      remindDaysBefore: 5,
    });
    await createSubscription(app, {
      name: '取消会员',
      amount: '10.00',
      status: 'cancelled',
      nextRenewalDate: '2026-03-17',
      remindDaysBefore: 5,
    });
    await createSubscription(app, {
      name: '远期会员',
      amount: '10.00',
      nextRenewalDate: '2026-06-01',
      remindDaysBefore: 5,
    });
    const overdueSub = await createSubscription(app, {
      name: '逾期续费',
      amount: '10.00',
      nextRenewalDate: '2026-03-01',
      remindDaysBefore: 5,
    });

    const firstRun = runSubscriptionRenewalReminders(
      db,
      config,
      new Date('2026-03-15T01:00:00.000Z'),
    );
    assert.equal(firstRun.evaluated, 3);
    assert.equal(firstRun.created, 3);
    const secondRun = runSubscriptionRenewalReminders(
      db,
      config,
      new Date('2026-03-15T01:05:00.000Z'),
    );
    assert.equal(secondRun.evaluated, 3);
    assert.equal(secondRun.created, 0);

    const excluded = db
      .prepare(
        "SELECT COUNT(*) AS count FROM notification_log WHERE ref_title IN ('暂停会员', '取消会员', '远期会员')",
      )
      .get() as { count: number };
    assert.equal(excluded.count, 0);

    const privateRow = db
      .prepare('SELECT * FROM notification_log WHERE ref_id = ?')
      .get(privateSub.id) as Record<string, unknown>;
    assert.equal(privateRow.ref_title, '有 1 条提醒');
    assert.ok(!JSON.stringify(privateRow).includes('私密订阅名'));
    const overdueRow = db
      .prepare('SELECT ref_title FROM notification_log WHERE ref_id = ?')
      .get(overdueSub.id) as { ref_title: string } | undefined;
    assert.equal(overdueRow?.ref_title, '逾期续费');

    // 通知拉取接口（默认未读）
    const listRes = await app.api('GET', '/api/notifications');
    assert.equal(listRes.statusCode, 200, listRes.body);
    const list = listRes.json<NotificationListDto>();
    assert.equal(list.items.length, 3);
    assert.equal(list.unreadCount, 3);
    assert.equal(list.channels.inApp.available, true);
    assert.equal(list.channels.inApp.status, 'active');
    assert.equal(list.channels.webPush.available, false);
    assert.equal(list.channels.webPush.configured, false);
    assert.equal(list.channels.webPush.status, 'not_configured');
    assert.ok(!listRes.body.includes('私密订阅名'));
    const privateItem = list.items.find((item) => item.refId === privateSub.id);
    assert.equal(privateItem?.refTitle, '有 1 条提醒');
    assert.equal(privateItem?.body, '有 1 条提醒，请打开查看');
    assert.equal(privateItem?.type, 'subscription_renewal');
    assert.equal(privateItem?.title, '续费提醒');
    const normalItem = list.items.find((item) => item.refId === normal.id);
    assert.equal(normalItem?.body, '订阅「云盘会员」即将续费');
    const overdueItem = list.items.find((item) => item.refId === overdueSub.id);
    assert.ok(overdueItem);

    // 续费后下一次续费日期变化，产生新的 occurrence 通知
    const renewRes = await app.api('POST', `/api/subscriptions/${normal.id}/renew`);
    assert.equal(renewRes.statusCode, 200, renewRes.body);
    const afterRenew = runSubscriptionRenewalReminders(
      db,
      config,
      new Date('2026-03-15T01:10:00.000Z'),
    );
    assert.equal(afterRenew.created, 0);
    const nextCycle = runSubscriptionRenewalReminders(
      db,
      config,
      new Date('2026-04-15T01:00:00.000Z'),
    );
    assert.equal(nextCycle.created, 1);
    const normalRows = db
      .prepare('SELECT event_key FROM notification_log WHERE ref_id = ?')
      .all(normal.id) as Array<{ event_key: string }>;
    assert.equal(normalRows.length, 2);
    assert.notEqual(normalRows[0]?.event_key, normalRows[1]?.event_key);

    // 标记已读
    const targetId = normalItem?.id ?? '';
    const readOne = await app.api('POST', '/api/notifications/read', { ids: [targetId] });
    assert.equal(readOne.statusCode, 200, readOne.body);
    assert.deepEqual(readOne.json(), { updated: 1, unreadCount: 3 });

    const unreadAfterRead = (
      await app.api('GET', '/api/notifications')
    ).json<NotificationListDto>();
    assert.ok(unreadAfterRead.items.every((item) => item.id !== targetId));
    assert.equal(unreadAfterRead.unreadCount, 3);

    const allList = (
      await app.api('GET', '/api/notifications?all=1')
    ).json<NotificationListDto>();
    const readItem = allList.items.find((item) => item.id === targetId);
    assert.ok(readItem?.readAt);
    assert.equal(allList.unreadCount, 3);
    assert.equal(allList.items.length, 4);

    const readAgain = await app.api('POST', '/api/notifications/read', { ids: [targetId] });
    assert.deepEqual(readAgain.json(), { updated: 0, unreadCount: 3 });

    const readAll = await app.api('POST', '/api/notifications/read', { all: true });
    assert.deepEqual(readAll.json(), { updated: 3, unreadCount: 0 });
    const emptyUnread = (
      await app.api('GET', '/api/notifications')
    ).json<NotificationListDto>();
    assert.equal(emptyUnread.items.length, 0);
    assert.equal(emptyUnread.unreadCount, 0);

    const badRead = await app.api('POST', '/api/notifications/read', {});
    assert.equal(badRead.statusCode, 400);
    const badReadIds = await app.api('POST', '/api/notifications/read', { ids: [] });
    assert.equal(badReadIds.statusCode, 400);
    const badType = await app.api('POST', '/api/notifications/read', { all: 'yes' });
    assert.equal(badType.statusCode, 400);
  });
});

test('逾期摘要：每日幂等、次日重新生成与通知脱敏展示', async () => {
  await withApp(async (app) => {
    const { config } = app;
    const db = app.ctx.db;
    const overdueA = await createTask(app, {
      title: '逾期任务A',
      dueDate: '2026-03-15',
    });
    const overdueB = await createTask(app, {
      title: '逾期任务B',
      dueDate: '2026-03-10',
    });
    const privateOverdue = await createTask(app, {
      title: '私密逾期标题',
      dueDate: '2026-03-15',
      sensitivity: 'private',
    });
    const doneOverdue = await createTask(app, {
      title: '已完成逾期',
      dueDate: '2026-03-14',
    });
    const completeRes = await app.api('POST', `/api/tasks/${doneOverdue.id}/complete`);
    assert.equal(completeRes.statusCode, 200);
    const archivedOverdue = await createTask(app, {
      title: '归档逾期',
      dueDate: '2026-03-13',
    });
    const archiveRes = await app.api('PATCH', `/api/tasks/${archivedOverdue.id}`, {
      status: 'archived',
    });
    assert.equal(archiveRes.statusCode, 200);
    await createTask(app, { title: '未来任务', dueDate: '2026-03-20' });

    const day1 = new Date('2026-03-16T01:00:00.000Z');
    const first = runOverdueSummary(db, config, day1);
    assert.equal(first.created, 1);
    assert.equal(first.overdueCount, 3);
    assert.equal(first.date, '2026-03-16');
    const repeat = runOverdueSummary(db, config, new Date('2026-03-16T05:00:00.000Z'));
    assert.equal(repeat.created, 0);
    const day2 = new Date('2026-03-17T01:00:00.000Z');
    const nextDay = runOverdueSummary(db, config, day2);
    assert.equal(nextDay.created, 1);
    assert.equal(nextDay.overdueCount, 3);
    assert.equal(nextDay.date, '2026-03-17');
    const summaryRows = db
      .prepare("SELECT * FROM notification_log WHERE type = 'overdue_summary'")
      .all() as Array<{ ref_title: string; event_key: string }>;
    assert.equal(summaryRows.length, 2);
    assert.ok(summaryRows.every((row) => row.ref_title === '3 项任务已逾期'));
    assert.ok(!JSON.stringify(summaryRows).includes('私密逾期标题'));

    // 同期任务提醒 + 逾期摘要一起通过接口返回，私密项仅显示占位
    const taskReminders = runTaskReminders(db, config, day1);
    assert.equal(taskReminders.created, 3);
    const listRes = await app.api('GET', '/api/notifications');
    assert.equal(listRes.statusCode, 200, listRes.body);
    const list = listRes.json<NotificationListDto>();
    assert.equal(list.unreadCount, 5);
    assert.ok(!listRes.body.includes('私密逾期标题'));
    const privateItem = list.items.find((item) => item.refId === privateOverdue.id);
    assert.equal(privateItem?.refTitle, '有 1 条提醒');
    assert.equal(privateItem?.body, '有 1 条提醒，请打开查看');
    const normalItem = list.items.find((item) => item.refId === overdueA.id);
    assert.equal(normalItem?.body, '任务「逾期任务A」即将到期');
    const summaryItem = list.items.find((item) => item.type === 'overdue_summary');
    assert.equal(summaryItem?.title, '逾期摘要');
    assert.equal(summaryItem?.body, '3 项任务已逾期');
    const overdueBItem = list.items.find((item) => item.refId === overdueB.id);
    assert.ok(overdueBItem);

    // 全部完成后不再产生新的逾期摘要
    for (const task of [overdueA, overdueB, privateOverdue]) {
      const res = await app.api('POST', `/api/tasks/${task.id}/complete`);
      assert.equal(res.statusCode, 200, res.body);
    }
    const day3 = runOverdueSummary(db, config, new Date('2026-03-18T01:00:00.000Z'));
    assert.equal(day3.created, 0);
    assert.equal(day3.overdueCount, 0);
  });
});
