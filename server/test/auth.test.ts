import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const TEST_SECRET = 'daydeck-auth-test-secret-0123456789abcdef';
const PASSWORD = 'correct-horse-battery';
const NEW_PASSWORD = 'new-correct-horse-battery';

type TestContext = {
  ctx: AppContext;
  cleanup: () => Promise<void>;
};

async function createTestApp(): Promise<TestContext> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-auth-'));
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

async function initCsrf(ctx: TestContext): Promise<{ csrfToken: string; cookie: string }> {
  const res = await ctx.ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
  assert.equal(res.statusCode, 200);
  const body = res.json() as { csrfToken: string };
  const cookies = parseSetCookie(res.headers as Record<string, unknown>);
  assert.ok(cookies.daydeck_csrf, 'GET /api/auth/me 应设置 CSRF Cookie');
  return {
    csrfToken: body.csrfToken,
    cookie: `daydeck_csrf=${cookies.daydeck_csrf}`,
  };
}

async function setupAccount(ctx: TestContext): Promise<{
  csrfToken: string;
  cookie: string;
  sessionCookie: string;
}> {
  const csrf = await initCsrf(ctx);
  const res = await ctx.ctx.app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    headers: {
      cookie: csrf.cookie,
      'x-csrf-token': csrf.csrfToken,
    },
    payload: { password: PASSWORD, displayName: 'Owner' },
  });
  assert.equal(res.statusCode, 201);
  const cookies = parseSetCookie(res.headers as Record<string, unknown>);
  const sessionCookie = `daydeck_session=${cookies.daydeck_session}`;
  assert.ok(cookies.daydeck_session, 'setup 应设置会话 Cookie');
  return { ...csrf, sessionCookie, cookie: `${csrf.cookie}; ${sessionCookie}` };
}

test('首次启动：me 返回 setupRequired 且生成 CSRF Cookie', async () => {
  const t = await createTestApp();
  try {
    const res = await t.ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
    assert.equal(res.statusCode, 200);
    const body = res.json() as {
      authenticated: boolean;
      setupRequired: boolean;
      user: unknown;
      csrfToken: string;
    };
    assert.equal(body.authenticated, false);
    assert.equal(body.setupRequired, true);
    assert.equal(body.user, null);
    assert.ok(body.csrfToken.length >= 20);
  } finally {
    await t.cleanup();
  }
});

test('未登录访问业务 API 返回 401，健康检查保持公开', async () => {
  const t = await createTestApp();
  try {
    const health = await t.ctx.app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
    const backup = await t.ctx.app.inject({ method: 'POST', url: '/api/data/backup' });
    assert.equal(backup.statusCode, 401);
    const backupBody = backup.json() as { error: { code: string } };
    assert.equal(backupBody.error.code, 'UNAUTHENTICATED');
  } finally {
    await t.cleanup();
  }
});

test('首次设置需要 CSRF 且只能成功一次', async () => {
  const t = await createTestApp();
  try {
    const csrf = await initCsrf(t);
    const noCsrf = await t.ctx.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: { cookie: csrf.cookie },
      payload: { password: PASSWORD },
    });
    assert.equal(noCsrf.statusCode, 403);

    const ok = await t.ctx.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: { cookie: csrf.cookie, 'x-csrf-token': csrf.csrfToken },
      payload: { password: PASSWORD, displayName: 'Owner' },
    });
    assert.equal(ok.statusCode, 201);
    const setup = parseSetCookie(ok.headers as Record<string, unknown>);
    assert.ok(setup.daydeck_session);
    const sessionCookie = `daydeck_session=${setup.daydeck_session}`;

    const me = await t.ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: `${csrf.cookie}; ${sessionCookie}` },
    });
    const meBody = me.json() as {
      authenticated: boolean;
      setupRequired: boolean;
      user: { username: string };
    };
    assert.equal(meBody.authenticated, true);
    assert.equal(meBody.setupRequired, false);
    assert.equal(meBody.user.username, 'owner');

    const again = await t.ctx.app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      headers: { cookie: csrf.cookie, 'x-csrf-token': csrf.csrfToken },
      payload: { password: PASSWORD },
    });
    assert.equal(again.statusCode, 409);
    const againBody = again.json() as { error: { code: string } };
    assert.equal(againBody.error.code, 'ALREADY_SETUP');
  } finally {
    await t.cleanup();
  }
});

test('登录后业务 API 可用，但写操作缺少 CSRF 返回 403', async () => {
  const t = await createTestApp();
  try {
    const account = await setupAccount(t);
    const backupNoCsrf = await t.ctx.app.inject({
      method: 'POST',
      url: '/api/data/backup',
      headers: { cookie: account.cookie },
    });
    assert.equal(backupNoCsrf.statusCode, 403);

    const backup = await t.ctx.app.inject({
      method: 'POST',
      url: '/api/data/backup',
      headers: { cookie: account.cookie, 'x-csrf-token': account.csrfToken },
    });
    assert.equal(backup.statusCode, 201);
  } finally {
    await t.cleanup();
  }
});

test('登出后旧会话失效', async () => {
  const t = await createTestApp();
  try {
    const account = await setupAccount(t);
    const logout = await t.ctx.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: account.cookie, 'x-csrf-token': account.csrfToken },
    });
    assert.equal(logout.statusCode, 204);

    const me = await t.ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: account.cookie },
    });
    assert.equal((me.json() as { authenticated: boolean }).authenticated, false);

    const backup = await t.ctx.app.inject({
      method: 'POST',
      url: '/api/data/backup',
      headers: { cookie: account.cookie, 'x-csrf-token': account.csrfToken },
    });
    assert.equal(backup.statusCode, 401);
  } finally {
    await t.cleanup();
  }
});

test('同一 IP 登录失败 10 次/分钟后返回 429', async () => {
  const t = await createTestApp();
  try {
    const account = await setupAccount(t);
    for (let i = 0; i < 10; i += 1) {
      const res = await t.ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { cookie: account.cookie, 'x-csrf-token': account.csrfToken },
        payload: { password: 'wrong-password' },
      });
      assert.equal(res.statusCode, 401, `第 ${i + 1} 次错误密码应返回 401`);
    }
    const blocked = await t.ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { cookie: account.cookie, 'x-csrf-token': account.csrfToken },
      payload: { password: PASSWORD },
    });
    assert.equal(blocked.statusCode, 429);
    assert.ok(blocked.headers['retry-after']);
  } finally {
    await t.cleanup();
  }
});

test('改密后旧会话失效，新会话可继续访问', async () => {
  const t = await createTestApp();
  try {
    const account = await setupAccount(t);
    const changed = await t.ctx.app.inject({
      method: 'PATCH',
      url: '/api/auth/password',
      headers: { cookie: account.cookie, 'x-csrf-token': account.csrfToken },
      payload: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
    });
    assert.equal(changed.statusCode, 200);
    const cookies = parseSetCookie(changed.headers as Record<string, unknown>);
    const newCookie = `daydeck_session=${cookies.daydeck_session}`;

    const oldMe = await t.ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: account.cookie },
    });
    assert.equal((oldMe.json() as { authenticated: boolean }).authenticated, false);

    const newMe = await t.ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: `${account.cookie.split('; ')[0]}; ${newCookie}` },
    });
    const newBody = newMe.json() as { authenticated: boolean };
    assert.equal(newBody.authenticated, true);
  } finally {
    await t.cleanup();
  }
});

test('会话空闲过期后需要重新登录', async () => {
  const t = await createTestApp();
  try {
    const account = await setupAccount(t);
    const past = new Date(Date.now() - 60_000).toISOString();
    t.ctx.db
      .prepare('UPDATE sessions SET idle_expires_at = ? WHERE revoked_at IS NULL')
      .run(past);
    const me = await t.ctx.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: account.cookie },
    });
    assert.equal((me.json() as { authenticated: boolean }).authenticated, false);
  } finally {
    await t.cleanup();
  }
});
