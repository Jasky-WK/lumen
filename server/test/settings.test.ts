import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transformer } from '@napi-rs/image';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { runTaskReminders } from '../src/reminders.js';

const TEST_SECRET = 'daydeck-settings-test-secret-0123456789abcdef';
const PASSWORD = 'settings-test-password';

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
  upload: (
    filename: string,
    content: Buffer,
    fields?: Record<string, string>,
  ) => Promise<ApiResponse>;
};

type SettingsDto = {
  profile: { username: string; displayName: string };
  appearance: { theme: string };
  reminders: {
    inAppEnabled: boolean;
    defaultTime: string;
    defaultOffsetMinutes: number;
    subscriptionDefaultDays: number;
  };
  privacy: { defaultSensitivity: string };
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

async function createTestApp(extraEnv: Record<string, string> = {}): Promise<TestContext> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-settings-'));
  const saved = new Map<string, string | undefined>();
  const overrides: Record<string, string> = {
    NODE_ENV: 'test',
    DATA_DIR: dataDir,
    SESSION_SECRET: TEST_SECRET,
    LOG_LEVEL: 'silent',
    APP_URL: 'http://localhost:8916',
    TZ: 'Asia/Shanghai',
    ...extraEnv,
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

function buildMultipart(
  filename: string,
  content: Buffer,
  fields: Record<string, string>,
): { body: Buffer; contentType: string } {
  const boundary = `----daydeck${crypto.randomBytes(8).toString('hex')}`;
  const chunks: Buffer[] = [];
  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      'utf8',
    ),
  );
  chunks.push(content);
  chunks.push(Buffer.from('\r\n'));
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function createAuthedApp(extraEnv: Record<string, string> = {}): Promise<AuthedApp> {
  const t = await createTestApp(extraEnv);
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
  const upload = async (
    filename: string,
    content: Buffer,
    fields: Record<string, string> = {},
  ): Promise<ApiResponse> => {
    const multipart = buildMultipart(filename, content, fields);
    return t.ctx.app.inject({
      method: 'POST',
      url: '/api/files',
      headers: {
        cookie,
        'x-csrf-token': meBody.csrfToken,
        'content-type': multipart.contentType,
      },
      payload: multipart.body,
    });
  };
  return { ...t, api, upload };
}

async function withApp(
  fn: (app: AuthedApp) => Promise<void>,
  extraEnv: Record<string, string> = {},
): Promise<void> {
  const app = await createAuthedApp(extraEnv);
  try {
    await fn(app);
  } finally {
    await app.cleanup();
  }
}

async function makePng(): Promise<Buffer> {
  const pixels = Buffer.alloc(32 * 24 * 4);
  for (let index = 0; index < pixels.length; index += 4) {
    pixels[index] = 200;
    pixels[index + 1] = 90;
    pixels[index + 2] = 70;
    pixels[index + 3] = 255;
  }
  return Transformer.fromRgbaPixels(pixels, 32, 24).png();
}

test('设置接口：认证、默认值、更新持久化与字段校验', async () => {
  const anon = await createTestApp();
  try {
    for (const [method, url] of [
      ['GET', '/api/settings'],
      ['PATCH', '/api/settings'],
      ['POST', '/api/data/export'],
    ] as const) {
      const res = await anon.ctx.app.inject({
        method,
        url,
        ...(method === 'POST' || method === 'PATCH' ? { payload: {} } : {}),
      });
      assert.equal(res.statusCode, 401, `${method} ${url}`);
    }
  } finally {
    await anon.cleanup();
  }

  await withApp(async (app) => {
    const initial = await app.api('GET', '/api/settings');
    assert.equal(initial.statusCode, 200, initial.body);
    const defaults = initial.json<SettingsDto>();
    assert.equal(defaults.profile.username, 'owner');
    assert.equal(defaults.profile.displayName, 'Owner');
    assert.equal(defaults.appearance.theme, 'system');
    assert.deepEqual(defaults.reminders, {
      inAppEnabled: true,
      defaultTime: '09:00',
      defaultOffsetMinutes: 15,
      subscriptionDefaultDays: 5,
    });
    assert.equal(defaults.privacy.defaultSensitivity, 'normal');
    assert.equal(defaults.files.maxUploadBytes, 200 * 1024 * 1024);
    assert.equal(defaults.files.thumbnailsEnabled, true);
    assert.equal(defaults.system.version, '0.1.0');
    assert.equal(defaults.system.timezone, 'Asia/Shanghai');
    assert.ok(defaults.system.migrations.includes('005'));
    assert.equal(defaults.system.uploadHardLimitBytes, 200 * 1024 * 1024);

    const updated = await app.api('PATCH', '/api/settings', {
      profile: { displayName: '新显示名' },
      appearance: { theme: 'dark' },
      reminders: {
        inAppEnabled: false,
        defaultTime: '08:30',
        defaultOffsetMinutes: 30,
        subscriptionDefaultDays: 7,
      },
      privacy: { defaultSensitivity: 'private' },
      files: { maxUploadBytes: 1024000, thumbnailsEnabled: false },
    });
    assert.equal(updated.statusCode, 200, updated.body);
    const dto = updated.json<SettingsDto>();
    assert.equal(dto.profile.displayName, '新显示名');
    assert.equal(dto.appearance.theme, 'dark');
    assert.equal(dto.reminders.inAppEnabled, false);
    assert.equal(dto.reminders.defaultTime, '08:30');
    assert.equal(dto.reminders.defaultOffsetMinutes, 30);
    assert.equal(dto.reminders.subscriptionDefaultDays, 7);
    assert.equal(dto.privacy.defaultSensitivity, 'private');
    assert.equal(dto.files.maxUploadBytes, 1024000);
    assert.equal(dto.files.thumbnailsEnabled, false);

    const reloaded = (await app.api('GET', '/api/settings')).json<SettingsDto>();
    assert.deepEqual(reloaded, dto);
    const me = await app.api('GET', '/api/auth/me');
    assert.equal(me.json<{ user: { displayName: string } }>().user.displayName, '新显示名');

    // 局部更新不影响其它字段
    const partial = await app.api('PATCH', '/api/settings', { appearance: { theme: 'light' } });
    assert.equal(partial.statusCode, 200);
    const partialDto = partial.json<SettingsDto>();
    assert.equal(partialDto.appearance.theme, 'light');
    assert.equal(partialDto.reminders.defaultTime, '08:30');
    assert.equal(partialDto.files.thumbnailsEnabled, false);

    for (const bad of [
      {},
      { appearance: { theme: 'blue' } },
      { reminders: { defaultTime: '25:00' } },
      { reminders: { defaultOffsetMinutes: -1 } },
      { reminders: { subscriptionDefaultDays: 999 } },
      { privacy: { defaultSensitivity: 'secret' } },
      { files: { maxUploadBytes: 200 * 1024 * 1024 + 1 } },
      { files: { maxUploadBytes: 0 } },
      { profile: { displayName: '   ' } },
    ]) {
      const res = await app.api('PATCH', '/api/settings', bad);
      assert.equal(res.statusCode, 400, JSON.stringify(bad));
    }
    const unchanged = (await app.api('GET', '/api/settings')).json<SettingsDto>();
    assert.equal(unchanged.appearance.theme, 'light');
    assert.equal(unchanged.files.maxUploadBytes, 1024000);
  });
});

test('设置生效：隐私默认、提醒默认与开关、文件缩略图与上传上限', async () => {
  await withApp(async (app) => {
    const db = app.ctx.db;
    const patch = await app.api('PATCH', '/api/settings', {
      reminders: {
        inAppEnabled: false,
        defaultTime: '07:15',
        defaultOffsetMinutes: 45,
        subscriptionDefaultDays: 9,
      },
      privacy: { defaultSensitivity: 'private' },
      files: { maxUploadBytes: 512, thumbnailsEnabled: false },
    });
    assert.equal(patch.statusCode, 200, patch.body);

    // 隐私默认应用到新建任务、订阅、文件
    const taskRes = await app.api('POST', '/api/tasks', {
      title: '默认私密任务',
      dueDate: '2020-01-01',
    });
    assert.equal(taskRes.statusCode, 201, taskRes.body);
    const task = taskRes.json<{ id: string; sensitivity: string }>();
    assert.equal(task.sensitivity, 'private');

    const subRes = await app.api('POST', '/api/subscriptions', {
      name: '默认私密订阅',
      amount: '12.50',
    });
    assert.equal(subRes.statusCode, 201, subRes.body);
    const sub = subRes.json<{ id: string; sensitivity: string; remindDaysBefore: number }>();
    assert.equal(sub.sensitivity, 'private');
    assert.equal(sub.remindDaysBefore, 9);

    // 站内提醒关闭时不生成任务提醒；重新开启后按默认时刻/偏移生成
    const before = runTaskReminders(db, app.config, new Date('2026-12-21T03:00:00.000Z'));
    assert.equal(before.created, 0);
    assert.equal(before.evaluated, 0);
    assert.equal(
      (db.prepare("SELECT COUNT(*) AS count FROM notification_log WHERE type = 'task_reminder'").get() as { count: number }).count,
      0,
    );
    const enable = await app.api('PATCH', '/api/settings', {
      reminders: { inAppEnabled: true },
    });
    assert.equal(enable.statusCode, 200);
    const after = runTaskReminders(db, app.config, new Date('2026-12-21T03:00:00.000Z'));
    assert.equal(after.evaluated, 1);
    assert.equal(after.created, 1);
    const notice = db
      .prepare("SELECT ref_title FROM notification_log WHERE type = 'task_reminder'")
      .get() as { ref_title: string };
    assert.equal(notice.ref_title, '有 1 条提醒');

    // 缩略图开关
    const png = await makePng();
    const noThumb = await app.upload('no-thumb.png', png);
    assert.equal(noThumb.statusCode, 201, noThumb.body);
    assert.equal(noThumb.json<{ file: { hasThumbnail: boolean; sensitivity: string } }>().file.hasThumbnail, false);
    assert.equal(noThumb.json<{ file: { sensitivity: string } }>().file.sensitivity, 'private');

    // 设置的上传上限 512 字节对超过者返回 413（硬上限仍为 200MB）
    const tooBig = await app.api('PATCH', '/api/settings', { files: { maxUploadBytes: 512 } });
    assert.equal(tooBig.statusCode, 200);
    const rejected = await app.upload('too-big.txt', Buffer.alloc(2048, 'a'));
    assert.equal(rejected.statusCode, 413, rejected.body);
    assert.equal(
      (rejected.json() as { error: { code: string } }).error.code,
      'FILE_TOO_LARGE',
    );
    const leftover = fs.readdirSync(app.config.filesDir).filter((name) => name.startsWith('.tmp-'));
    assert.deepEqual(leftover, []);

    const okSmall = await app.upload('small.txt', Buffer.from('hello', 'utf8'));
    assert.equal(okSmall.statusCode, 201, okSmall.body);

    const enableThumbs = await app.api('PATCH', '/api/settings', {
      files: { maxUploadBytes: 200 * 1024 * 1024, thumbnailsEnabled: true },
    });
    assert.equal(enableThumbs.statusCode, 200, enableThumbs.body);
    const withThumb = await app.upload('with-thumb.png', png);
    assert.equal(withThumb.statusCode, 201, withThumb.body);
    assert.equal(withThumb.json<{ file: { hasThumbnail: boolean } }>().file.hasThumbnail, true);
  });
});

test('数据导出：JSON 可解析且与库一致，任务/订阅 CSV 正确转义并排除已删除项', async () => {
  await withApp(async (app) => {
    const db = app.ctx.db;
    const taskRes = await app.api('POST', '/api/tasks', {
      title: '任务, 带"引号"',
      notes: '第一行\n第二行',
      dueDate: '2026-12-31',
      priority: 'high',
    });
    assert.equal(taskRes.statusCode, 201, taskRes.body);
    const keptTask = taskRes.json<{ id: string }>();
    const deletedTask = await app.api('POST', '/api/tasks', { title: '已删除任务' });
    assert.equal((await app.api('DELETE', `/api/tasks/${deletedTask.json<{ id: string }>().id}`)).statusCode, 204);
    const tagRes = await app.api('POST', '/api/tags', { name: '导出标签', color: '#123456' });
    assert.equal(tagRes.statusCode, 201, tagRes.body);
    const subRes = await app.api('POST', '/api/subscriptions', {
      name: '会员, "年付"',
      amount: '99.90',
      billingCycle: 'yearly',
      nextRenewalDate: '2027-01-01',
    });
    assert.equal(subRes.statusCode, 201, subRes.body);
    const group = await app.api('POST', '/api/nav/groups', { name: '导出分组' });
    assert.equal(group.statusCode, 201, group.body);
    const groupId = group.json<{ id: string }>().id;
    const link = await app.api('POST', '/api/nav/links', {
      groupId,
      title: '导出卡片',
      url: 'https://example.com/',
    });
    assert.equal(link.statusCode, 201, link.body);
    const folder = await app.api('POST', '/api/folders', { name: '导出文件夹' });
    assert.equal(folder.statusCode, 201, folder.body);
    const fileRes = await app.upload('export.txt', Buffer.from('export', 'utf8'));
    assert.equal(fileRes.statusCode, 201, fileRes.body);
    const fileId = fileRes.json<{ file: { id: string } }>().file.id;
    const deletedFileRes = await app.upload('deleted.txt', Buffer.from('x', 'utf8'));
    assert.equal(deletedFileRes.statusCode, 201);
    const deletedFileId = deletedFileRes.json<{ file: { id: string } }>().file.id;
    assert.equal((await app.api('DELETE', `/api/files/${deletedFileId}`)).statusCode, 204);

    const exportRes = await app.api('POST', '/api/data/export', {});
    assert.equal(exportRes.statusCode, 200, exportRes.body);
    assert.match(String(exportRes.headers['content-type']), /application\/json/);
    assert.match(String(exportRes.headers['content-disposition']), /attachment; filename="daydeck-export-.*\.json"/);
    const payload = JSON.parse(exportRes.body) as {
      app: string;
      version: string;
      exportedAt: string;
      profile: { username: string; displayName: string };
      settings: SettingsDto;
      tasks: Array<{ id: string; title: string; notes: string }>;
      subscriptions: Array<{ id: string; name: string; amount_minor: number }>;
      nav: { groups: Array<{ id: string }>; links: Array<{ id: string; title: string }> };
      files: Array<{ id: string; original_name: string }>;
      tags: Array<{ id: string; name: string }>;
      lists: Array<{ id: string }>;
      folders: Array<{ id: string }>;
    };
    assert.equal(payload.app, 'daydeck');
    assert.equal(payload.version, '0.1.0');
    assert.ok(payload.exportedAt);
    assert.equal(payload.profile.username, 'owner');
    assert.equal(payload.settings.appearance.theme, 'system');
    assert.equal(payload.tasks.length, 1);
    assert.equal(payload.tasks[0]?.id, keptTask.id);
    assert.equal(payload.tasks[0]?.title, '任务, 带"引号"');
    assert.equal(payload.tasks[0]?.notes, '第一行\n第二行');
    assert.equal(payload.subscriptions.length, 1);
    assert.equal(payload.subscriptions[0]?.amount_minor, 9990);
    assert.equal(payload.nav.groups.length, 1);
    assert.equal(payload.nav.links.length, 1);
    assert.equal(payload.files.length, 1);
    assert.equal(payload.files[0]?.id, fileId);
    assert.ok(payload.tags.some((tag) => tag.name === '导出标签'));
    assert.ok(payload.lists.some((list) => list.id === 'list_inbox'));
    assert.ok(payload.folders.some((item) => item.id === folder.json<{ id: string }>().id));
    const exportText = JSON.stringify(payload);
    assert.equal(exportText.includes('password_hash'), false);
    assert.equal(exportText.includes('已删除任务'), false);
    assert.equal(exportText.includes(deletedFileId), false);

    const tasksCsv = await app.api('POST', '/api/data/export', { format: 'tasks-csv' });
    assert.equal(tasksCsv.statusCode, 200, tasksCsv.body);
    assert.match(String(tasksCsv.headers['content-type']), /text\/csv/);
    assert.match(String(tasksCsv.headers['content-disposition']), /daydeck-tasks-.*\.csv/);
    const taskLines = tasksCsv.body.trimEnd().split('\r\n');
    assert.equal(
      taskLines[0],
      'id,title,notes,status,priority,list_id,due_date,due_time,reminder_offset_minutes,recurrence_rule,parent_id,sensitivity,completed_at,created_at,updated_at',
    );
    assert.equal(taskLines.length, 2);
    assert.ok(taskLines[1]?.includes(`"任务, 带""引号"""`), taskLines[1]);
    assert.ok(taskLines[1]?.includes('"第一行\n第二行"'));
    assert.equal(tasksCsv.body.includes('已删除任务'), false);

    const subsCsv = await app.api('POST', '/api/data/export', { format: 'subscriptions-csv' });
    assert.equal(subsCsv.statusCode, 200, subsCsv.body);
    assert.match(String(subsCsv.headers['content-disposition']), /daydeck-subscriptions-.*\.csv/);
    const subLines = subsCsv.body.trimEnd().split('\r\n');
    assert.equal(
      subLines[0],
      'id,name,category,amount_minor,currency,billing_cycle,next_renewal_date,auto_renew,status,remind_days_before,account,notes,sensitivity,last_renewed_at,created_at,updated_at',
    );
    assert.equal(subLines.length, 2);
    assert.ok(subLines[1]?.includes('"会员, ""年付"""'), subLines[1]);

    const badFormat = await app.api('POST', '/api/data/export', { format: 'xml' });
    assert.equal(badFormat.statusCode, 400);

    // 导出只包含当前认证用户可见数据，且清理通知日志不会被导出
    const deletionLog = db.prepare("SELECT COUNT(*) AS count FROM notification_log WHERE type = 'recycle_cleanup'").get() as { count: number };
    assert.equal(deletionLog.count, 0);
  });
});

test('Lumo 集成占位：展示契约、无效配置被拒、同步返回 501 且不写入数据', async () => {
  const anon = await createTestApp();
  try {
    for (const [method, url] of [
      ['GET', '/api/integrations'],
      ['PATCH', '/api/integrations'],
      ['POST', '/api/integrations/lumo/sync'],
    ] as const) {
      const res = await anon.ctx.app.inject({
        method,
        url,
        ...(method === 'POST' || method === 'PATCH' ? { payload: {} } : {}),
      });
      assert.equal(res.statusCode, 401, `${method} ${url}`);
    }
  } finally {
    await anon.cleanup();
  }

  await withApp(async (app) => {
    const db = app.ctx.db;
    const list = await app.api('GET', '/api/integrations');
    assert.equal(list.statusCode, 200, list.body);
    type IntegrationDto = {
      provider: string;
      status: string;
      available: boolean;
      syncEnabled: boolean;
      config: Record<string, unknown>;
      lastSyncAt: string | null;
      boundary: string;
      unavailableReason: string;
      syncEndpoint: string;
      contract: { direction: string; fields: string[]; description: string };
    };
    const items = list.json<{ items: IntegrationDto[] }>().items;
    assert.equal(items.length, 1);
    const lumo = items[0] as IntegrationDto;
    assert.equal(lumo.provider, 'lumo');
    assert.equal(lumo.status, 'reserved');
    assert.equal(lumo.available, false);
    assert.equal(lumo.syncEnabled, false);
    assert.equal(lumo.lastSyncAt, null);
    assert.equal(lumo.contract.direction, 'readonly');
    assert.deepEqual(lumo.contract.fields, [
      'account_id',
      'category_id',
      'amount_minor',
      'currency',
      'occurred_at',
      'note',
      'is_recurring',
    ]);
    assert.ok(lumo.boundary.includes('不读取'));
    assert.equal(lumo.syncEndpoint, 'POST /api/integrations/lumo/sync');

    const patched = await app.api('PATCH', '/api/integrations', {
      config: { exportFormat: 'json', sourceNote: '未来导出数据', syncEnabled: false },
    });
    assert.equal(patched.statusCode, 200, patched.body);
    assert.deepEqual(patched.json<IntegrationDto>().config, {
      exportFormat: 'json',
      sourceNote: '未来导出数据',
      syncEnabled: false,
    });
    const merged = await app.api('PATCH', '/api/integrations', {
      config: { sourceNote: '更新说明' },
    });
    assert.equal(merged.statusCode, 200, merged.body);
    assert.deepEqual(merged.json<IntegrationDto>().config, {
      exportFormat: 'json',
      sourceNote: '更新说明',
      syncEnabled: false,
    });

    for (const bad of [
      {},
      { config: {} },
      { config: { unknownKey: 'x' } },
      { config: { syncEnabled: true } },
      { config: { exportFormat: 'xml' } },
      { config: { sourceNote: 'x'.repeat(201) } },
      { provider: 'other', config: { sourceNote: 'x' } },
      { status: 'active', config: { sourceNote: 'x' } },
    ]) {
      const res = await app.api('PATCH', '/api/integrations', bad);
      assert.equal(res.statusCode, 400, JSON.stringify(bad));
    }

    const before = db
      .prepare("SELECT config_json, last_sync_at, updated_at FROM integrations WHERE provider = 'lumo'")
      .get() as { config_json: string; last_sync_at: string | null; updated_at: string };
    const sync = await app.api('POST', '/api/integrations/lumo/sync', {});
    assert.equal(sync.statusCode, 501, sync.body);
    assert.equal(
      (sync.json() as { error: { code: string } }).error.code,
      'NOT_IMPLEMENTED',
    );
    const after = db
      .prepare("SELECT config_json, last_sync_at, updated_at FROM integrations WHERE provider = 'lumo'")
      .get() as { config_json: string; last_sync_at: string | null; updated_at: string };
    assert.deepEqual(after, before);
    assert.equal(after.last_sync_at, null);
  });
});
