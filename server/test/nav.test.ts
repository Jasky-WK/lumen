import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { sanitizeNavUrl } from '../src/nav.js';

const TEST_SECRET = 'daydeck-nav-test-secret-0123456789abcdef';
const PASSWORD = 'nav-test-password';

type TestContext = {
  ctx: AppContext;
  config: AppConfig;
  cleanup: () => Promise<void>;
};

type ApiResponse = {
  statusCode: number;
  body: string;
  json: <T = unknown>() => T;
};

type AuthedApp = TestContext & {
  api: (method: string, url: string, payload?: unknown) => Promise<ApiResponse>;
};

type GroupDto = {
  id: string;
  name: string;
  slug: string;
  color: string;
  sortOrder: number;
  isPrivate: boolean;
  linkCount: number;
};

type LinkDto = {
  id: string;
  groupId: string;
  title: string;
  description: string;
  iconType: string;
  iconValue: string;
  url: string;
  internalUrl: string | null;
  preferInternal: boolean;
  openInNewTab: boolean;
  isPrivate: boolean;
  sortOrder: number;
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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-nav-'));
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

async function createGroup(app: AuthedApp, payload: Record<string, unknown>): Promise<GroupDto> {
  const res = await app.api('POST', '/api/nav/groups', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<GroupDto>();
}

async function createLink(app: AuthedApp, payload: Record<string, unknown>): Promise<LinkDto> {
  const res = await app.api('POST', '/api/nav/links', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<LinkDto>();
}

test('导航接口要求认证，并拒绝 javascript:/data: 等非 http(s) 地址', async () => {
  assert.equal(sanitizeNavUrl('https://example.com/path?q=1'), 'https://example.com/path?q=1');
  assert.equal(sanitizeNavUrl('http://192.168.1.4:5666/'), 'http://192.168.1.4:5666/');
  for (const bad of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'ftp://example.com',
    '//example.com',
    'not-a-url',
    'https://example.com/a b',
    '',
  ]) {
    assert.equal(sanitizeNavUrl(bad), null, bad);
  }

  const anon = await createTestApp();
  try {
    for (const [method, url] of [
      ['GET', '/api/nav/groups'],
      ['POST', '/api/nav/groups'],
      ['GET', '/api/nav/links'],
      ['POST', '/api/nav/links'],
      ['POST', '/api/nav/reorder'],
    ] as const) {
      const res = await anon.ctx.app.inject({
        method,
        url,
        ...(method === 'POST' ? { payload: {} } : {}),
      });
      assert.equal(res.statusCode, 401, `${method} ${url}`);
    }
  } finally {
    await anon.cleanup();
  }

  await withApp(async (app) => {
    const group = await createGroup(app, { name: 'NAS 服务' });
    assert.equal(group.color, '#4C7DF0');
    assert.equal(group.slug, 'nas');
    assert.equal(group.isPrivate, false);
    const chineseGroup = await createGroup(app, { name: '中文分组' });
    assert.match(chineseGroup.slug, /^group-[a-z0-9]+$/);

    for (const url of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///tmp/x',
      '/relative',
    ]) {
      const res = await app.api('POST', '/api/nav/links', {
        groupId: group.id,
        title: '恶意',
        url,
      });
      assert.equal(res.statusCode, 400, `${url} → ${res.body}`);
      assert.equal(res.json<{ error: { code: string } }>().error.code, 'VALIDATION_ERROR');
    }

    const invalidInternal = await app.api('POST', '/api/nav/links', {
      groupId: group.id,
      title: '内网恶意',
      url: 'https://example.com',
      internalUrl: 'javascript:alert(1)',
    });
    assert.equal(invalidInternal.statusCode, 400);
    assert.equal(
      invalidInternal.json<{ error: { code: string } }>().error.code,
      'VALIDATION_ERROR',
    );

    const link = await createLink(app, {
      groupId: group.id,
      title: '服务',
      url: 'https://example.com',
    });
    const patched = await app.api('PATCH', `/api/nav/links/${link.id}`, {
      url: 'javascript:alert(1)',
    });
    assert.equal(patched.statusCode, 400, patched.body);
    assert.equal(patched.json<{ error: { code: string } }>().error.code, 'VALIDATION_ERROR');
    const internalPatch = await app.api('PATCH', `/api/nav/links/${link.id}`, {
      internalUrl: 'data:text/html,x',
    });
    assert.equal(internalPatch.statusCode, 400);

    const noGroup = await app.api('POST', '/api/nav/links', {
      groupId: 'navgrp_missing',
      title: '无分组',
      url: 'https://example.com',
    });
    assert.equal(noGroup.statusCode, 400);
    assert.equal(noGroup.json<{ error: { code: string } }>().error.code, 'NAV_GROUP_NOT_FOUND');
  });
});

test('导航分组与卡片 CRUD：软删除、筛选搜索、删除分组级联隐藏卡片', async () => {
  await withApp(async (app) => {
    const db = app.ctx.db;
    const g1 = await createGroup(app, { name: '常用', color: '#4C7DF0', isPrivate: false });
    const g2 = await createGroup(app, { name: '私密服务', color: '#E87461', isPrivate: true });
    assert.equal(g2.isPrivate, true);

    const invalidGroup = await app.api('POST', '/api/nav/groups', { name: '' });
    assert.equal(invalidGroup.statusCode, 400);
    const invalidColor = await app.api('POST', '/api/nav/groups', { name: 'x', color: 'red' });
    assert.equal(invalidColor.statusCode, 400);
    const invalidSlug = await app.api('POST', '/api/nav/groups', { name: 'x', slug: 'Bad Slug!' });
    assert.equal(invalidSlug.statusCode, 400);

    const patchedGroup = await app.api('PATCH', `/api/nav/groups/${g1.id}`, {
      name: '常用服务',
      slug: 'common-services',
    });
    assert.equal(patchedGroup.statusCode, 200, patchedGroup.body);
    assert.equal(patchedGroup.json<GroupDto>().slug, 'common-services');

    const l1 = await createLink(app, {
      groupId: g1.id,
      title: '飞牛 NAS',
      description: '家庭存储',
      iconType: 'letter',
      iconValue: '飞',
      url: 'http://192.168.1.4:5666/',
      internalUrl: 'http://192.168.1.4:5666/',
      preferInternal: true,
    });
    assert.equal(l1.url, 'http://192.168.1.4:5666/');
    assert.equal(l1.preferInternal, true);
    assert.equal(l1.openInNewTab, true);

    const l2 = await createLink(app, {
      groupId: g1.id,
      title: 'Daydeck 文档',
      url: 'https://example.com/docs',
      isPrivate: true,
      openInNewTab: false,
    });
    assert.equal(l2.isPrivate, true);
    assert.equal(l2.openInNewTab, false);
    const l3 = await createLink(app, {
      groupId: g2.id,
      title: '私密面板',
      url: 'https://secret.example.com/',
      isPrivate: true,
    });

    const groups = await app.api('GET', '/api/nav/groups');
    assert.equal(groups.statusCode, 200, groups.body);
    const groupItems = groups.json<{ items: GroupDto[] }>().items;
    assert.equal(groupItems.find((item) => item.id === g1.id)?.linkCount, 2);
    assert.equal(groupItems.find((item) => item.id === g2.id)?.linkCount, 1);

    const links = await app.api('GET', '/api/nav/links');
    assert.equal(links.statusCode, 200, links.body);
    assert.equal(links.json<{ total: number }>().total, 3);

    const byGroup = await app.api('GET', `/api/nav/links?groupId=${g1.id}`);
    assert.deepEqual(
      byGroup.json<{ items: LinkDto[] }>().items.map((item) => item.id),
      [l1.id, l2.id],
    );
    const search = await app.api('GET', `/api/nav/links?search=${encodeURIComponent('飞牛')}`);
    assert.deepEqual(
      search.json<{ items: LinkDto[] }>().items.map((item) => item.id),
      [l1.id],
    );
    const missingGroup = await app.api('GET', '/api/nav/links?groupId=navgrp_missing');
    assert.equal(missingGroup.statusCode, 404);

    const updatedLink = await app.api('PATCH', `/api/nav/links/${l2.id}`, {
      title: 'Daydeck 帮助',
      description: '使用说明',
      url: 'https://example.com/help',
      internalUrl: null,
      iconValue: 'D',
    });
    assert.equal(updatedLink.statusCode, 200, updatedLink.body);
    const updatedDto = updatedLink.json<LinkDto>();
    assert.equal(updatedDto.title, 'Daydeck 帮助');
    assert.equal(updatedDto.url, 'https://example.com/help');
    assert.equal(updatedDto.internalUrl, null);

    // 软删除卡片：列表中消失，数据库保留 deleted_at
    assert.equal((await app.api('DELETE', `/api/nav/links/${l2.id}`)).statusCode, 204);
    const afterDelete = await app.api('GET', '/api/nav/links');
    assert.equal(afterDelete.json<{ total: number }>().total, 2);
    const deletedRow = db.prepare('SELECT deleted_at FROM nav_links WHERE id = ?').get(l2.id) as {
      deleted_at: string | null;
    };
    assert.ok(deletedRow.deleted_at);
    assert.equal((await app.api('DELETE', `/api/nav/links/${l2.id}`)).statusCode, 404);

    // 删除分组：分组及其卡片一并软删除并从列表隐藏
    assert.equal((await app.api('DELETE', `/api/nav/groups/${g2.id}`)).statusCode, 204);
    const groupsAfter = await app.api('GET', '/api/nav/groups');
    assert.deepEqual(
      groupsAfter.json<{ items: GroupDto[] }>().items.map((item) => item.id),
      [g1.id],
    );
    const linksAfter = await app.api('GET', '/api/nav/links');
    assert.deepEqual(
      linksAfter.json<{ items: LinkDto[] }>().items.map((item) => item.id),
      [l1.id],
    );
    const hiddenLink = db
      .prepare('SELECT deleted_at, group_id FROM nav_links WHERE id = ?')
      .get(l3.id) as { deleted_at: string | null; group_id: string };
    assert.ok(hiddenLink.deleted_at);
    assert.equal((await app.api('GET', `/api/nav/links?groupId=${g2.id}`)).statusCode, 404);
    assert.equal((await app.api('DELETE', `/api/nav/groups/${g2.id}`)).statusCode, 404);
  });
});

test('导航排序：分组与卡片拖拽排序、卡片跨分组移动、无效 ID 回滚', async () => {
  await withApp(async (app) => {
    const g1 = await createGroup(app, { name: 'A 组' });
    const g2 = await createGroup(app, { name: 'B 组' });
    const a1 = await createLink(app, { groupId: g1.id, title: 'A1', url: 'https://a1.example.com/' });
    const a2 = await createLink(app, { groupId: g1.id, title: 'A2', url: 'https://a2.example.com/' });
    const b1 = await createLink(app, { groupId: g2.id, title: 'B1', url: 'https://b1.example.com/' });

    const reorder = await app.api('POST', '/api/nav/reorder', {
      groups: [g2.id, g1.id],
      links: [
        { groupId: g1.id, ids: [a2.id, b1.id] },
        { groupId: g2.id, ids: [a1.id] },
      ],
    });
    assert.equal(reorder.statusCode, 200, reorder.body);
    const dto = reorder.json<{ groups: GroupDto[]; links: LinkDto[] }>();
    assert.deepEqual(
      dto.groups.map((item) => item.id),
      [g2.id, g1.id],
    );
    const groups = await app.api('GET', '/api/nav/groups');
    assert.deepEqual(
      groups.json<{ items: GroupDto[] }>().items.map((item) => item.id),
      [g2.id, g1.id],
    );
    const links = await app.api('GET', '/api/nav/links');
    const items = links.json<{ items: LinkDto[] }>().items;
    assert.equal(items.find((item) => item.id === b1.id)?.groupId, g1.id);
    assert.equal(items.find((item) => item.id === a1.id)?.groupId, g2.id);
    const group1Links = items.filter((item) => item.groupId === g1.id);
    assert.deepEqual(
      group1Links.map((item) => item.id),
      [a2.id, b1.id],
    );

    const empty = await app.api('POST', '/api/nav/reorder', {});
    assert.equal(empty.statusCode, 400);

    const unknownLink = await app.api('POST', '/api/nav/reorder', {
      groups: [g1.id, g2.id],
      links: [{ groupId: g1.id, ids: ['navlnk_missing'] }],
    });
    assert.equal(unknownLink.statusCode, 400);
    assert.equal(unknownLink.json<{ error: { code: string } }>().error.code, 'NAV_LINK_NOT_FOUND');
    // 事务回滚：分组顺序保持上一次成功结果
    const afterRollback = await app.api('GET', '/api/nav/groups');
    assert.deepEqual(
      afterRollback.json<{ items: GroupDto[] }>().items.map((item) => item.id),
      [g2.id, g1.id],
    );

    const unknownGroup = await app.api('POST', '/api/nav/reorder', {
      groups: ['navgrp_missing'],
    });
    assert.equal(unknownGroup.statusCode, 400);
    assert.equal(unknownGroup.json<{ error: { code: string } }>().error.code, 'NAV_GROUP_NOT_FOUND');
  });
});
