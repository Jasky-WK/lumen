import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { addMonthsClamped, parseYMD, todayInTimeZone } from '../src/time.js';

const TEST_SECRET = 'daydeck-subs-test-secret-0123456789abcdef';
const PASSWORD = 'subs-test-password';

type TestContext = {
  ctx: AppContext;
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

type SubscriptionDto = {
  id: string;
  name: string;
  category: string;
  amountMinor: number;
  currency: 'CNY' | 'USD';
  billingCycle: string;
  nextRenewalDate: string | null;
  autoRenew: boolean;
  quota: string;
  status: string;
  remindDaysBefore: number;
  account: string;
  notes: string;
  sensitivity: string;
  deletedAt: string | null;
  lastRenewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  annualMinor: number;
  monthlyMinor: number;
  daysUntilRenewal: number | null;
};

type SubscriptionListDto = {
  items: SubscriptionDto[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  summary: {
    CNY: { monthlyMinor: number; annualMinor: number; activeCount: number };
    USD: { monthlyMinor: number; annualMinor: number; activeCount: number };
  };
};

type RenewResultDto = {
  subscription: SubscriptionDto;
  renewal: { id: string; undoExpiresAt: string };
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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-subs-'));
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

async function createSub(
  app: AuthedApp,
  payload: Record<string, unknown>,
): Promise<SubscriptionDto> {
  const res = await app.api('POST', '/api/subscriptions', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<SubscriptionDto>();
}

test('订阅接口要求认证、金额精度校验与默认值', async () => {
  const anon = await createTestApp();
  try {
    for (const [method, url] of [
      ['GET', '/api/subscriptions'],
      ['POST', '/api/subscriptions'],
    ] as const) {
      const res = await anon.ctx.app.inject({ method, url });
      assert.equal(res.statusCode, 401, `${method} ${url}`);
    }
    const health = await anon.ctx.app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
    const migrations = (health.json() as { db: { migrations: string[] } }).db.migrations;
    assert.deepEqual(migrations, ['001', '002', '003', '004', '005']);
    // 迁移 004 将 subscriptions.remind_days_before 默认值更新为 5
    anon.ctx.db
      .prepare("INSERT INTO subscriptions (id, user_id, name) VALUES ('sub_schema', 'usr_local', '默认测试')")
      .run();
    const row = anon.ctx.db
      .prepare("SELECT remind_days_before FROM subscriptions WHERE id = 'sub_schema'")
      .get() as { remind_days_before: number };
    assert.equal(row.remind_days_before, 5);
  } finally {
    await anon.cleanup();
  }

  await withApp(async (app) => {
    const emptyName = await app.api('POST', '/api/subscriptions', { amount: '19.99' });
    assert.equal(emptyName.statusCode, 400);

    const missingAmount = await app.api('POST', '/api/subscriptions', { name: '无金额' });
    assert.equal(missingAmount.statusCode, 400);

    const tooPrecise = await app.api('POST', '/api/subscriptions', {
      name: '超精度',
      amount: '12.345',
    });
    assert.equal(tooPrecise.statusCode, 400);
    assert.match(tooPrecise.body, /两位小数/);

    const negative = await app.api('POST', '/api/subscriptions', {
      name: '负数',
      amount: '-1',
    });
    assert.equal(negative.statusCode, 400);
    assert.match(negative.body, /不能为负数/);

    const badFormat = await app.api('POST', '/api/subscriptions', {
      name: '格式错误',
      amount: 'abc',
    });
    assert.equal(badFormat.statusCode, 400);

    const negativeMinor = await app.api('POST', '/api/subscriptions', {
      name: '负数分',
      amountMinor: -1,
    });
    assert.equal(negativeMinor.statusCode, 400);

    const floatMinor = await app.api('POST', '/api/subscriptions', {
      name: '浮点分',
      amountMinor: 12.5,
    });
    assert.equal(floatMinor.statusCode, 400);

    const badCurrency = await app.api('POST', '/api/subscriptions', {
      name: '欧元',
      amount: '19.99',
      currency: 'EUR',
    });
    assert.equal(badCurrency.statusCode, 400);

    const badCycle = await app.api('POST', '/api/subscriptions', {
      name: '周付',
      amount: '19.99',
      billingCycle: 'weekly',
    });
    assert.equal(badCycle.statusCode, 400);

    const badDate = await app.api('POST', '/api/subscriptions', {
      name: '坏日期',
      amount: '19.99',
      nextRenewalDate: '2026-02-30',
    });
    assert.equal(badDate.statusCode, 400);

    const badRemind = await app.api('POST', '/api/subscriptions', {
      name: '负提醒',
      amountMinor: 100,
      remindDaysBefore: -1,
    });
    assert.equal(badRemind.statusCode, 400);

    const mismatch = await app.api('POST', '/api/subscriptions', {
      name: '金额不一致',
      amount: '19.99',
      amountMinor: 2000,
    });
    assert.equal(mismatch.statusCode, 400);
    assert.equal((mismatch.json() as { error: { code: string } }).error.code, 'AMOUNT_MISMATCH');

    const created = await createSub(app, {
      name: 'ChatGPT Plus',
      amount: '19.99',
      amountMinor: 1999,
    });
    assert.equal(created.amountMinor, 1999);
    assert.equal(created.currency, 'CNY');
    assert.equal(created.billingCycle, 'monthly');
    assert.equal(created.category, '其他');
    assert.equal(created.status, 'active');
    assert.equal(created.autoRenew, true);
    assert.equal(created.remindDaysBefore, 5);
    assert.equal(created.sensitivity, 'normal');
    assert.equal(created.nextRenewalDate, null);
    assert.equal(created.annualMinor, 23988);
    assert.equal(created.monthlyMinor, 1999);

    const smallAmount = await createSub(app, { name: '小数金额', amount: '0.5' });
    assert.equal(smallAmount.amountMinor, 50);

    const minorOnly = await createSub(app, { name: '整数分', amountMinor: 1234 });
    assert.equal(minorOnly.amountMinor, 1234);

    const missingPatch = await app.api('PATCH', '/api/subscriptions/sub_missing', {
      name: 'x',
    });
    assert.equal(missingPatch.statusCode, 404);
    const emptyPatch = await app.api('PATCH', `/api/subscriptions/${created.id}`, {});
    assert.equal(emptyPatch.statusCode, 400);
    const precisionPatch = await app.api('PATCH', `/api/subscriptions/${created.id}`, {
      amount: '1.234',
    });
    assert.equal(precisionPatch.statusCode, 400);
    const missingDelete = await app.api('DELETE', '/api/subscriptions/sub_missing');
    assert.equal(missingDelete.statusCode, 404);
  });
});

test('订阅 CRUD、CNY/USD 分币种汇总、筛选分页与软删除', async () => {
  await withApp(async (app) => {
    const sMonthly = await createSub(app, {
      name: '云盘会员',
      category: '效率',
      amount: '30.00',
      currency: 'CNY',
      billingCycle: 'monthly',
      nextRenewalDate: '2026-03-20',
    });
    const sQuarterly = await createSub(app, {
      name: '效率工具',
      category: '效率',
      amount: '300.00',
      currency: 'CNY',
      billingCycle: 'quarterly',
      nextRenewalDate: '2026-04-01',
    });
    const sYearly = await createSub(app, {
      name: '存储会员',
      category: '存储',
      amount: '120.00',
      currency: 'CNY',
      billingCycle: 'yearly',
      nextRenewalDate: '2026-06-01',
    });
    const sOneTime = await createSub(app, {
      name: '一次性服务',
      amount: '50.00',
      billingCycle: 'one_time',
      nextRenewalDate: null,
    });
    const sUsdMonthly = await createSub(app, {
      name: 'ChatGPT Plus',
      category: 'AI',
      amountMinor: 2000,
      currency: 'USD',
      billingCycle: 'monthly',
      nextRenewalDate: '2026-03-18',
    });
    const sUsdSemi = await createSub(app, {
      name: 'Notion',
      category: 'AI',
      amount: '60.00',
      currency: 'USD',
      billingCycle: 'semiannual',
      nextRenewalDate: '2026-09-01',
    });
    const sPaused = await createSub(app, {
      name: '暂停会员',
      amount: '99.00',
      nextRenewalDate: '2026-03-01',
      status: 'paused',
    });
    const sCancelled = await createSub(app, {
      name: '取消会员',
      amount: '5.00',
      currency: 'USD',
      nextRenewalDate: '2026-03-02',
      status: 'cancelled',
    });
    const sPrivate = await createSub(app, {
      name: '私密订阅名',
      amount: '88.00',
      billingCycle: 'yearly',
      nextRenewalDate: '2026-05-01',
      sensitivity: 'private',
      account: 'secret@example.com',
      notes: 'secret-note',
    });

    // 单个订阅的摊销公式
    assert.equal(sMonthly.annualMinor, 36000);
    assert.equal(sMonthly.monthlyMinor, 3000);
    assert.equal(sQuarterly.annualMinor, 120000);
    assert.equal(sQuarterly.monthlyMinor, 10000);
    assert.equal(sYearly.annualMinor, 12000);
    assert.equal(sYearly.monthlyMinor, 1000);
    assert.equal(sOneTime.annualMinor, 0);
    assert.equal(sOneTime.monthlyMinor, 0);
    assert.equal(sUsdMonthly.annualMinor, 24000);
    assert.equal(sUsdMonthly.monthlyMinor, 2000);
    assert.equal(sUsdSemi.annualMinor, 12000);
    assert.equal(sUsdSemi.monthlyMinor, 1000);

    const list = (await app.api('GET', '/api/subscriptions')).json<SubscriptionListDto>();
    assert.equal(list.total, 9);
    assert.equal(list.items.length, 9);
    assert.deepEqual(
      list.items.map((item) => item.id),
      [
        sPaused.id,
        sCancelled.id,
        sUsdMonthly.id,
        sMonthly.id,
        sQuarterly.id,
        sPrivate.id,
        sYearly.id,
        sUsdSemi.id,
        sOneTime.id,
      ],
    );
    // 仅 active 参与汇总，CNY 与 USD 不混算
    assert.deepEqual(list.summary, {
      CNY: { monthlyMinor: 14733, annualMinor: 176800, activeCount: 5 },
      USD: { monthlyMinor: 3000, annualMinor: 36000, activeCount: 2 },
    });

    const todayStr = todayInTimeZone('Asia/Shanghai');
    const monthlyDto = list.items.find((item) => item.id === sMonthly.id);
    assert.equal(monthlyDto?.daysUntilRenewal !== null, true);
    assert.equal(monthlyDto?.daysUntilRenewal, Math.round(
      (Date.UTC(
        Number('2026-03-20'.slice(0, 4)),
        Number('2026-03-20'.slice(5, 7)) - 1,
        Number('2026-03-20'.slice(8, 10)),
      ) -
        Date.UTC(
          Number(todayStr.slice(0, 4)),
          Number(todayStr.slice(5, 7)) - 1,
          Number(todayStr.slice(8, 10)),
        )) /
        86_400_000,
    ));
    const oneTimeDto = list.items.find((item) => item.id === sOneTime.id);
    assert.equal(oneTimeDto?.daysUntilRenewal, null);
    const privateDto = list.items.find((item) => item.id === sPrivate.id);
    assert.equal(privateDto?.sensitivity, 'private');
    assert.equal(privateDto?.account, 'secret@example.com');

    // 筛选
    const active = (
      await app.api('GET', '/api/subscriptions?status=active')
    ).json<SubscriptionListDto>();
    assert.equal(active.total, 7);
    assert.ok(active.items.every((item) => item.status === 'active'));
    assert.deepEqual(active.summary, list.summary);

    const usd = (
      await app.api('GET', '/api/subscriptions?currency=USD')
    ).json<SubscriptionListDto>();
    assert.equal(usd.total, 3);
    assert.deepEqual(
      usd.items.map((item) => item.id),
      [sCancelled.id, sUsdMonthly.id, sUsdSemi.id],
    );

    const usdActive = (
      await app.api('GET', '/api/subscriptions?status=active&currency=USD')
    ).json<SubscriptionListDto>();
    assert.equal(usdActive.total, 2);

    const ai = (
      await app.api('GET', '/api/subscriptions?category=AI')
    ).json<SubscriptionListDto>();
    assert.equal(ai.total, 2);

    const search = (
      await app.api('GET', '/api/subscriptions?search=会员')
    ).json<SubscriptionListDto>();
    assert.equal(search.total, 4);
    const searchCase = (
      await app.api('GET', '/api/subscriptions?search=chatgpt')
    ).json<SubscriptionListDto>();
    assert.equal(searchCase.total, 1);
    assert.equal(searchCase.items[0]?.id, sUsdMonthly.id);

    // 分页
    const page1 = (
      await app.api('GET', '/api/subscriptions?page=1&pageSize=3')
    ).json<SubscriptionListDto>();
    assert.equal(page1.items.length, 3);
    assert.equal(page1.total, 9);
    assert.equal(page1.hasMore, true);
    const page3 = (
      await app.api('GET', '/api/subscriptions?page=3&pageSize=3')
    ).json<SubscriptionListDto>();
    assert.equal(page3.items.length, 3);
    assert.equal(page3.hasMore, false);

    const detail = (await app.api('GET', `/api/subscriptions/${sMonthly.id}`)).json<SubscriptionDto>();
    assert.equal(detail.name, '云盘会员');

    // 更新全部字段
    const patchedRes = await app.api('PATCH', `/api/subscriptions/${sQuarterly.id}`, {
      name: '季度工具',
      category: '工具',
      amount: '310.50',
      currency: 'USD',
      billingCycle: 'yearly',
      nextRenewalDate: '2026-04-15',
      autoRenew: false,
      quota: '100GB',
      status: 'paused',
      remindDaysBefore: 3,
      account: 'acct@example.com',
      notes: '备注',
      sensitivity: 'private',
    });
    assert.equal(patchedRes.statusCode, 200, patchedRes.body);
    const patched = patchedRes.json<SubscriptionDto>();
    assert.equal(patched.amountMinor, 31050);
    assert.equal(patched.currency, 'USD');
    assert.equal(patched.billingCycle, 'yearly');
    assert.equal(patched.annualMinor, 31050);
    assert.equal(patched.monthlyMinor, 2588);
    assert.equal(patched.autoRenew, false);
    assert.equal(patched.quota, '100GB');
    assert.equal(patched.status, 'paused');
    assert.equal(patched.remindDaysBefore, 3);
    assert.equal(patched.account, 'acct@example.com');
    assert.equal(patched.notes, '备注');
    assert.equal(patched.sensitivity, 'private');

    const afterPatch = (await app.api('GET', '/api/subscriptions')).json<SubscriptionListDto>();
    assert.deepEqual(afterPatch.summary, {
      CNY: { monthlyMinor: 4733, annualMinor: 56800, activeCount: 4 },
      USD: { monthlyMinor: 3000, annualMinor: 36000, activeCount: 2 },
    });

    // 软删除后不再出现在列表与汇总中
    const deleted = await app.api('DELETE', `/api/subscriptions/${sYearly.id}`);
    assert.equal(deleted.statusCode, 204);
    assert.equal((await app.api('GET', `/api/subscriptions/${sYearly.id}`)).statusCode, 404);
    const afterDelete = (await app.api('GET', '/api/subscriptions')).json<SubscriptionListDto>();
    assert.equal(afterDelete.total, 8);
    assert.ok(afterDelete.items.every((item) => item.id !== sYearly.id));
    assert.deepEqual(afterDelete.summary, {
      CNY: { monthlyMinor: 3733, annualMinor: 44800, activeCount: 3 },
      USD: { monthlyMinor: 3000, annualMinor: 36000, activeCount: 2 },
    });
    assert.equal((await app.api('DELETE', `/api/subscriptions/${sYearly.id}`)).statusCode, 404);
  });
});

test('订阅续费周期推进、月末夹取与 8 秒撤销事务', async () => {
  await withApp(async (app) => {
    const monthly = await createSub(app, {
      name: '月度会员',
      amount: '30.00',
      billingCycle: 'monthly',
      nextRenewalDate: '2026-01-31',
    });
    const renewRes = await app.api('POST', `/api/subscriptions/${monthly.id}/renew`);
    assert.equal(renewRes.statusCode, 200, renewRes.body);
    const renewed = renewRes.json<RenewResultDto>();
    assert.equal(renewed.subscription.nextRenewalDate, '2026-02-28');
    assert.ok(renewed.subscription.lastRenewedAt);
    assert.equal(
      Date.parse(renewed.renewal.undoExpiresAt) - Date.parse(renewed.subscription.lastRenewedAt ?? ''),
      8000,
    );
    const renewalRow = app.ctx.db
      .prepare('SELECT * FROM subscription_renewals WHERE id = ?')
      .get(renewed.renewal.id) as { subscription_id: string; previous_state_json: string };
    assert.equal(renewalRow.subscription_id, monthly.id);
    assert.ok(renewalRow.previous_state_json.includes('2026-01-31'));

    const undoRes = await app.api('POST', `/api/subscriptions/${monthly.id}/undo-renew`);
    assert.equal(undoRes.statusCode, 200, undoRes.body);
    const restored = undoRes.json<{ subscription: SubscriptionDto }>().subscription;
    assert.equal(restored.nextRenewalDate, '2026-01-31');
    assert.equal(restored.lastRenewedAt, null);
    assert.equal(restored.updatedAt, monthly.updatedAt);
    const remainingRenewals = app.ctx.db
      .prepare('SELECT COUNT(*) AS count FROM subscription_renewals WHERE subscription_id = ?')
      .get(monthly.id) as { count: number };
    assert.equal(remainingRenewals.count, 0);

    const undoAgain = await app.api('POST', `/api/subscriptions/${monthly.id}/undo-renew`);
    assert.equal(undoAgain.statusCode, 404);
    assert.equal(
      (undoAgain.json() as { error: { code: string } }).error.code,
      'NO_RENEWAL',
    );

    // 季度：11/30 +3 月 -> 2/28
    const quarterly = await createSub(app, {
      name: '季度会员',
      amountMinor: 3000,
      billingCycle: 'quarterly',
      nextRenewalDate: '2026-11-30',
    });
    const quarterlyRenew = (
      await app.api('POST', `/api/subscriptions/${quarterly.id}/renew`)
    ).json<RenewResultDto>();
    assert.equal(quarterlyRenew.subscription.nextRenewalDate, '2027-02-28');

    // 半年：2027-08-31 +6 月 -> 2028-02-29（闰年夹取）
    const semiannual = await createSub(app, {
      name: '半年会员',
      amountMinor: 3000,
      billingCycle: 'semiannual',
      nextRenewalDate: '2027-08-31',
    });
    const semiRenew = (
      await app.api('POST', `/api/subscriptions/${semiannual.id}/renew`)
    ).json<RenewResultDto>();
    assert.equal(semiRenew.subscription.nextRenewalDate, '2028-02-29');

    // 年度：2028-02-29 +1 年 -> 2029-02-28
    const yearly = await createSub(app, {
      name: '年度会员',
      amountMinor: 3000,
      billingCycle: 'yearly',
      nextRenewalDate: '2028-02-29',
    });
    const yearlyRenew = (
      await app.api('POST', `/api/subscriptions/${yearly.id}/renew`)
    ).json<RenewResultDto>();
    assert.equal(yearlyRenew.subscription.nextRenewalDate, '2029-02-28');

    // 一次性订阅不可续费
    const oneTime = await createSub(app, {
      name: '一次性',
      amountMinor: 100,
      billingCycle: 'one_time',
    });
    const oneTimeRenew = await app.api('POST', `/api/subscriptions/${oneTime.id}/renew`);
    assert.equal(oneTimeRenew.statusCode, 400);
    assert.equal(
      (oneTimeRenew.json() as { error: { code: string } }).error.code,
      'ONE_TIME_NOT_RENEWABLE',
    );

    // 暂停订阅不可续费
    const paused = await createSub(app, {
      name: '暂停',
      amountMinor: 100,
      status: 'paused',
      nextRenewalDate: '2026-03-01',
    });
    const pausedRenew = await app.api('POST', `/api/subscriptions/${paused.id}/renew`);
    assert.equal(pausedRenew.statusCode, 409);
    assert.equal(
      (pausedRenew.json() as { error: { code: string } }).error.code,
      'SUBSCRIPTION_NOT_ACTIVE',
    );

    // 无续费日期：从今天推进并夹取
    const noDate = await createSub(app, {
      name: '无日期',
      amountMinor: 100,
      billingCycle: 'monthly',
    });
    const todayStr = todayInTimeZone('Asia/Shanghai');
    const expectedNext = addMonthsClamped(todayStr, 1, parseYMD(todayStr).day);
    const noDateRenew = (
      await app.api('POST', `/api/subscriptions/${noDate.id}/renew`)
    ).json<RenewResultDto>();
    assert.equal(noDateRenew.subscription.nextRenewalDate, expectedNext);

    // 连续续费撤销恢复上一步
    const chained = await createSub(app, {
      name: '连续续费',
      amountMinor: 100,
      billingCycle: 'monthly',
      nextRenewalDate: '2026-01-31',
    });
    const firstRenew = (
      await app.api('POST', `/api/subscriptions/${chained.id}/renew`)
    ).json<RenewResultDto>();
    assert.equal(firstRenew.subscription.nextRenewalDate, '2026-02-28');
    const secondRenew = (
      await app.api('POST', `/api/subscriptions/${chained.id}/renew`)
    ).json<RenewResultDto>();
    assert.equal(secondRenew.subscription.nextRenewalDate, '2026-03-28');
    const undoSecond = (
      await app.api('POST', `/api/subscriptions/${chained.id}/undo-renew`)
    ).json<{ subscription: SubscriptionDto }>();
    assert.equal(undoSecond.subscription.nextRenewalDate, '2026-02-28');
    const undoFirst = (
      await app.api('POST', `/api/subscriptions/${chained.id}/undo-renew`)
    ).json<{ subscription: SubscriptionDto }>();
    assert.equal(undoFirst.subscription.nextRenewalDate, '2026-01-31');

    // 续费后修改订阅导致撤销冲突
    const conflictSub = await createSub(app, {
      name: '冲突测试',
      amountMinor: 100,
      billingCycle: 'monthly',
      nextRenewalDate: '2026-05-31',
    });
    const conflictRenew = (
      await app.api('POST', `/api/subscriptions/${conflictSub.id}/renew`)
    ).json<RenewResultDto>();
    assert.equal(conflictRenew.subscription.nextRenewalDate, '2026-06-30');
    const modify = await app.api('PATCH', `/api/subscriptions/${conflictSub.id}`, {
      notes: '续费后修改',
    });
    assert.equal(modify.statusCode, 200);
    const conflictUndo = await app.api('POST', `/api/subscriptions/${conflictSub.id}/undo-renew`);
    assert.equal(conflictUndo.statusCode, 409, conflictUndo.body);
    assert.equal(
      (conflictUndo.json() as { error: { code: string } }).error.code,
      'UNDO_CONFLICT',
    );
    const stillRenewed = (
      await app.api('GET', `/api/subscriptions/${conflictSub.id}`)
    ).json<SubscriptionDto>();
    assert.equal(stillRenewed.nextRenewalDate, '2026-06-30');
    assert.equal(stillRenewed.notes, '续费后修改');

    // 超过 8 秒撤销被拒
    const expiredSub = await createSub(app, {
      name: '过期撤销',
      amountMinor: 100,
      billingCycle: 'monthly',
      nextRenewalDate: '2026-06-30',
    });
    const expiredRenew = (
      await app.api('POST', `/api/subscriptions/${expiredSub.id}/renew`)
    ).json<RenewResultDto>();
    app.ctx.db
      .prepare('UPDATE subscription_renewals SET undo_expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), expiredRenew.renewal.id);
    const expiredUndo = await app.api('POST', `/api/subscriptions/${expiredSub.id}/undo-renew`);
    assert.equal(expiredUndo.statusCode, 409, expiredUndo.body);
    assert.equal(
      (expiredUndo.json() as { error: { code: string } }).error.code,
      'UNDO_EXPIRED',
    );
    const stillAdvanced = (
      await app.api('GET', `/api/subscriptions/${expiredSub.id}`)
    ).json<SubscriptionDto>();
    assert.equal(stillAdvanced.nextRenewalDate, '2026-07-30');
  });
});
