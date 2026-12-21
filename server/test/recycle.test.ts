import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Transformer } from '@napi-rs/image';
import { buildApp, type AppContext } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { RECYCLE_RETENTION_DAYS, runRecycleCleanup } from '../src/recycle.js';

const TEST_SECRET = 'daydeck-recycle-test-secret-0123456789abcdef';
const PASSWORD = 'recycle-test-password';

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
  cookie: string;
  csrfToken: string;
};

type RecycleItemDto = {
  type: 'task' | 'subscription' | 'file' | 'folder';
  id: string;
  title: string;
  deletedAt: string;
  expiresAt: string;
  sensitivity: 'normal' | 'private';
  meta: Record<string, unknown>;
};

type RecycleListDto = {
  items: RecycleItemDto[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  counts: Record<'task' | 'subscription' | 'file' | 'folder', number>;
  retentionDays: number;
};

type PurgeResponse = {
  purged: Record<'task' | 'subscription' | 'file' | 'folder', number>;
  total: number;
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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-recycle-'));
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
  return { ...t, api, upload, cookie, csrfToken: meBody.csrfToken };
}

async function withApp(fn: (app: AuthedApp) => Promise<void>): Promise<void> {
  const app = await createAuthedApp();
  try {
    await fn(app);
  } finally {
    await app.cleanup();
  }
}

async function createTask(app: AuthedApp, payload: Record<string, unknown>): Promise<{ id: string }> {
  const res = await app.api('POST', '/api/tasks', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<{ id: string }>();
}

async function createSubscription(
  app: AuthedApp,
  payload: Record<string, unknown>,
): Promise<{ id: string }> {
  const res = await app.api('POST', '/api/subscriptions', payload);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<{ id: string }>();
}

async function createFolder(app: AuthedApp, name: string): Promise<{ id: string }> {
  const res = await app.api('POST', '/api/folders', { name });
  assert.equal(res.statusCode, 201, res.body);
  return res.json<{ id: string }>();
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

async function uploadFile(
  app: AuthedApp,
  filename: string,
  content: Buffer,
  fields: Record<string, string> = {},
): Promise<{ id: string }> {
  const res = await app.upload(filename, content, fields);
  assert.equal(res.statusCode, 201, res.body);
  return res.json<{ file: { id: string } }>().file;
}

async function listRecycle(app: AuthedApp, query = ''): Promise<RecycleListDto> {
  const res = await app.api('GET', `/api/recycle${query}`);
  assert.equal(res.statusCode, 200, res.body);
  return res.json<RecycleListDto>();
}

test('四类对象软删除进入回收站，按类型筛选并可恢复回对应模块', async () => {
  const anon = await createTestApp();
  try {
    for (const [method, url] of [
      ['GET', '/api/recycle'],
      ['POST', '/api/recycle/task/task_x/restore'],
      ['POST', '/api/recycle/purge'],
    ] as const) {
      const res = await anon.ctx.app.inject({
        method,
        url,
        ...(method === 'POST' ? { payload: { all: true } } : {}),
      });
      assert.equal(res.statusCode, 401, `${method} ${url}`);
    }
  } finally {
    await anon.cleanup();
  }

  await withApp(async (app) => {
    const task = await createTask(app, { title: '根任务' });
    await createTask(app, { title: '子任务', parentId: task.id });
    const subscription = await createSubscription(app, { name: '视频会员', amount: '25' });
    const folder = await createFolder(app, '资料夹');
    const nonEmptyFolder = await createFolder(app, '非空文件夹');
    const keptFile = await uploadFile(app, 'keep.txt', Buffer.from('keep', 'utf8'), {
      folderId: nonEmptyFolder.id,
    });
    const file = await uploadFile(app, 'note.txt', Buffer.from('hello', 'utf8'), {
      folderId: folder.id,
    });

    // 非空文件夹删除被拒并提示
    const rejected = await app.api('DELETE', `/api/folders/${nonEmptyFolder.id}`);
    assert.equal(rejected.statusCode, 409, rejected.body);
    assert.equal(rejected.json<{ error: { code: string } }>().error.code, 'FOLDER_NOT_EMPTY');

    assert.equal((await app.api('DELETE', `/api/tasks/${task.id}`)).statusCode, 204);
    assert.equal((await app.api('DELETE', `/api/subscriptions/${subscription.id}`)).statusCode, 204);
    assert.equal((await app.api('DELETE', `/api/files/${file.id}`)).statusCode, 204);
    // 文件软删除后文件夹为空，允许删除
    assert.equal((await app.api('DELETE', `/api/folders/${folder.id}`)).statusCode, 204);

    const all = await listRecycle(app);
    assert.equal(all.retentionDays, RECYCLE_RETENTION_DAYS);
    assert.deepEqual(all.counts, { task: 1, subscription: 1, file: 1, folder: 1 });
    assert.equal(all.total, 4);
    const taskItem = all.items.find((item) => item.type === 'task');
    assert.equal(taskItem?.id, task.id);
    assert.equal(taskItem?.meta.descendantCount, 1);
    const fileItem = all.items.find((item) => item.type === 'file');
    assert.equal(fileItem?.id, file.id);
    const expectedExpiry = new Date(
      Date.parse(fileItem?.deletedAt ?? '') + RECYCLE_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
    assert.equal(fileItem?.expiresAt, expectedExpiry);

    const filesOnly = await listRecycle(app, '?type=file');
    assert.equal(filesOnly.total, 1);
    assert.equal(filesOnly.items[0]?.type, 'file');
    assert.equal(filesOnly.counts.folder, 1);
    const paged = await listRecycle(app, '?page=2&pageSize=2');
    assert.equal(paged.items.length, 2);
    assert.equal(paged.hasMore, false);

    // 恢复任务：根与同批子任务一起恢复
    const restoreTaskRes = await app.api('POST', `/api/recycle/task/${task.id}/restore`);
    assert.equal(restoreTaskRes.statusCode, 200, restoreTaskRes.body);
    assert.equal(restoreTaskRes.json<{ restoredCount: number }>().restoredCount, 2);
    const tasksAfter = await app.api('GET', '/api/tasks');
    assert.equal(tasksAfter.statusCode, 200, tasksAfter.body);
    const taskIds = tasksAfter
      .json<{ items: Array<{ id: string }> }>()
      .items.map((item) => item.id);
    assert.ok(taskIds.includes(task.id));

    // 恢复订阅
    const restoreSubRes = await app.api(
      'POST',
      `/api/recycle/subscription/${subscription.id}/restore`,
    );
    assert.equal(restoreSubRes.statusCode, 200, restoreSubRes.body);
    const subAfter = await app.api('GET', `/api/subscriptions/${subscription.id}`);
    assert.equal(subAfter.statusCode, 200, subAfter.body);

    // 文件先恢复时所属文件夹仍已删除 → folderId 置空；随后恢复文件夹
    const restoreFileRes = await app.api('POST', `/api/recycle/file/${file.id}/restore`);
    assert.equal(restoreFileRes.statusCode, 200, restoreFileRes.body);
    const fileAfter = await app.api('GET', `/api/files/${file.id}`);
    assert.equal(fileAfter.statusCode, 200, fileAfter.body);
    assert.equal(fileAfter.json<{ folderId: string | null }>().folderId, null);
    const download = await app.api('GET', `/api/files/${file.id}/download`);
    assert.equal(download.statusCode, 200);
    assert.equal(download.body, 'hello');
    const restoreFolderRes = await app.api('POST', `/api/recycle/folder/${folder.id}/restore`);
    assert.equal(restoreFolderRes.statusCode, 200, restoreFolderRes.body);
    const folders = await app.api('GET', '/api/folders');
    assert.ok(
      folders
        .json<{ items: Array<{ id: string }> }>()
        .items.some((item) => item.id === folder.id),
    );

    // 恢复后回收站为空；重复恢复返回 404
    assert.equal((await listRecycle(app)).total, 0);
    const missing = await app.api('POST', `/api/recycle/task/${task.id}/restore`);
    assert.equal(missing.statusCode, 404);
    const badType = await app.api('POST', '/api/recycle/unknown/x/restore');
    assert.equal(badType.statusCode, 400);
    assert.equal(keptFile.id.length > 0, true);
  });
});

test('立即清理：物理删除文件与缩略图、清理日志脱敏并生成回收站通知', async () => {
  await withApp(async (app) => {
    const db = app.ctx.db;
    const privateTask = await createTask(app, {
      title: '绝密任务标题甲',
      sensitivity: 'private',
    });
    const childTask = await createTask(app, {
      title: '绝密子任务乙',
      parentId: privateTask.id,
      sensitivity: 'private',
    });
    const privateSub = await createSubscription(app, {
      name: '绝密订阅标题丙',
      amount: '10',
      sensitivity: 'private',
    });
    const folder = await createFolder(app, '待清理文件夹');
    const file = await uploadFile(app, 'secret-plan.png', await makePng(), {
      folderId: folder.id,
      sensitivity: 'private',
    });
    const stored = db
      .prepare('SELECT stored_name, thumb_path FROM files WHERE id = ?')
      .get(file.id) as { stored_name: string; thumb_path: string | null };
    const storedPath = path.join(app.config.filesDir, stored.stored_name);
    const thumbPath = stored.thumb_path
      ? path.join(app.config.thumbsDir, path.basename(stored.thumb_path))
      : null;
    assert.equal(fs.existsSync(storedPath), true);
    assert.equal(thumbPath !== null && fs.existsSync(thumbPath), true);

    for (const url of [
      `/api/tasks/${privateTask.id}`,
      `/api/subscriptions/${privateSub.id}`,
      `/api/files/${file.id}`,
    ]) {
      assert.equal((await app.api('DELETE', url)).statusCode, 204, url);
    }
    assert.equal((await app.api('DELETE', `/api/folders/${folder.id}`)).statusCode, 204);

    // 软删除阶段不删实体文件
    assert.equal(fs.existsSync(storedPath), true);
    assert.equal(thumbPath !== null && fs.existsSync(thumbPath), true);

    // 参数校验与不存在项
    assert.equal((await app.api('POST', '/api/recycle/purge', {})).statusCode, 400);
    assert.equal(
      (await app.api('POST', '/api/recycle/purge', { all: true, id: file.id })).statusCode,
      400,
    );
    const missing = await app.api('POST', '/api/recycle/purge', {
      type: 'file',
      id: 'file_missing',
    });
    assert.equal(missing.statusCode, 404);

    // 立即清理单个文件：DB 行、实体文件、缩略图一并清除
    const purgeFile = await app.api('POST', '/api/recycle/purge', { type: 'file', id: file.id });
    assert.equal(purgeFile.statusCode, 200, purgeFile.body);
    assert.equal(purgeFile.json<PurgeResponse>().total, 1);
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM files WHERE id = ?').get(file.id) as { count: number })
        .count,
      0,
    );
    assert.equal(fs.existsSync(storedPath), false);
    assert.equal(thumbPath !== null && fs.existsSync(thumbPath), false);
    const fileLog = db
      .prepare(
        'SELECT item_type, item_id, item_title_masked, deleted_at, purged_at, trigger FROM recycle_purge_log WHERE item_id = ?',
      )
      .get(file.id) as {
      item_type: string;
      item_id: string;
      item_title_masked: string;
      deleted_at: string | null;
      purged_at: string;
      trigger: string;
    };
    assert.equal(fileLog.item_type, 'file');
    assert.equal(fileLog.item_title_masked, '私密文件');
    assert.equal(fileLog.trigger, 'manual');
    assert.ok(fileLog.deleted_at);
    assert.ok(fileLog.purged_at);
    assert.equal((await app.api('POST', '/api/recycle/purge', { type: 'file', id: file.id })).statusCode, 404);

    // 清理任务会连同同批子任务一起物理删除
    const purgeTask = await app.api('POST', '/api/recycle/purge', {
      type: 'task',
      id: privateTask.id,
    });
    assert.equal(purgeTask.statusCode, 200, purgeTask.body);
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM tasks WHERE id IN (?, ?)').get(
        privateTask.id,
        childTask.id,
      ) as { count: number }).count,
      0,
    );
    const taskLogs = db
      .prepare("SELECT item_title_masked FROM recycle_purge_log WHERE item_type = 'task'")
      .all() as Array<{ item_title_masked: string }>;
    assert.ok(taskLogs.length >= 1);
    for (const row of taskLogs) assert.equal(row.item_title_masked, '私密任务');

    // 立即清理全部剩余项
    const purgeAll = await app.api('POST', '/api/recycle/purge', { all: true });
    assert.equal(purgeAll.statusCode, 200, purgeAll.body);
    const purgedAll = purgeAll.json<PurgeResponse>();
    assert.equal(purgedAll.total, 2);
    assert.equal(purgedAll.purged.subscription, 1);
    assert.equal(purgedAll.purged.folder, 1);
    assert.equal((await listRecycle(app)).total, 0);

    // 清理日志与通知：包含类型/ID/时间但不含原始私密标题
    const logs = db.prepare('SELECT * FROM recycle_purge_log').all() as Array<Record<string, unknown>>;
    assert.equal(logs.length, 5);
    const logsJson = JSON.stringify(logs);
    for (const secret of ['绝密任务标题甲', '绝密子任务乙', '绝密订阅标题丙', 'secret-plan.png']) {
      assert.equal(logsJson.includes(secret), false, secret);
    }
    const notifications = await app.api('GET', '/api/notifications?all=1');
    assert.equal(notifications.statusCode, 200, notifications.body);
    const items = notifications.json<{ items: Array<{ type: string; body: string; refTitle: string }> }>().items;
    const cleanupNotices = items.filter((item) => item.type === 'recycle_cleanup');
    assert.ok(cleanupNotices.length >= 1);
    for (const notice of cleanupNotices) {
      for (const secret of ['绝密任务标题甲', '绝密订阅标题丙', 'secret-plan.png']) {
        assert.equal(notice.body.includes(secret), false);
        assert.equal(notice.refTitle.includes(secret), false);
      }
    }
  });
});

test('30 天过期清理只清除超期项、重复运行幂等、保留未超期项与其实体文件', async () => {
  await withApp(async (app) => {
    const db = app.ctx.db;
    const oldTask = await createTask(app, { title: '旧私密任务标题', sensitivity: 'private' });
    const recentTask = await createTask(app, { title: '近期任务' });
    const oldSub = await createSubscription(app, { name: '过期订阅', amount: '20' });
    const oldFolder = await createFolder(app, '过期文件夹');
    const oldFile = await uploadFile(app, 'old.png', await makePng());
    const recentFile = await uploadFile(app, 'recent.txt', Buffer.from('recent', 'utf8'));

    for (const url of [
      `/api/tasks/${oldTask.id}`,
      `/api/tasks/${recentTask.id}`,
      `/api/subscriptions/${oldSub.id}`,
      `/api/files/${oldFile.id}`,
      `/api/files/${recentFile.id}`,
    ]) {
      assert.equal((await app.api('DELETE', url)).statusCode, 204, url);
    }
    assert.equal((await app.api('DELETE', `/api/folders/${oldFolder.id}`)).statusCode, 204);

    const oldIso = '2024-01-01T00:00:00.000Z';
    db.prepare('UPDATE tasks SET deleted_at = ? WHERE id = ?').run(oldIso, oldTask.id);
    db.prepare('UPDATE subscriptions SET deleted_at = ? WHERE id = ?').run(oldIso, oldSub.id);
    db.prepare('UPDATE files SET deleted_at = ? WHERE id = ?').run(oldIso, oldFile.id);
    db.prepare('UPDATE folders SET deleted_at = ? WHERE id = ?').run(oldIso, oldFolder.id);

    const oldFileRow = db
      .prepare('SELECT stored_name, thumb_path FROM files WHERE id = ?')
      .get(oldFile.id) as { stored_name: string; thumb_path: string | null };
    const recentFileRow = db
      .prepare('SELECT stored_name FROM files WHERE id = ?')
      .get(recentFile.id) as { stored_name: string };
    const oldPath = path.join(app.config.filesDir, oldFileRow.stored_name);
    const oldThumb = oldFileRow.thumb_path
      ? path.join(app.config.thumbsDir, path.basename(oldFileRow.thumb_path))
      : null;
    const recentPath = path.join(app.config.filesDir, recentFileRow.stored_name);
    assert.equal(fs.existsSync(oldPath), true);
    assert.equal(fs.existsSync(recentPath), true);

    const now = new Date('2026-12-21T04:00:00.000Z');
    const result = runRecycleCleanup(db, app.config, { now });
    assert.deepEqual(result.purged, { task: 1, subscription: 1, file: 1, folder: 1 });
    assert.equal(result.total, 4);
    assert.equal(
      result.cutoff,
      new Date(now.getTime() - RECYCLE_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    );

    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM tasks WHERE id = ?').get(oldTask.id) as { count: number }).count,
      0,
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM subscriptions WHERE id = ?').get(oldSub.id) as { count: number }).count,
      0,
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM files WHERE id = ?').get(oldFile.id) as { count: number }).count,
      0,
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM folders WHERE id = ?').get(oldFolder.id) as { count: number }).count,
      0,
    );
    assert.equal(fs.existsSync(oldPath), false);
    assert.equal(oldThumb !== null && fs.existsSync(oldThumb), false);
    assert.equal(fs.existsSync(recentPath), true);
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM tasks WHERE id = ?').get(recentTask.id) as { count: number }).count,
      1,
    );
    assert.equal(
      (db.prepare('SELECT COUNT(*) AS count FROM files WHERE id = ?').get(recentFile.id) as { count: number }).count,
      1,
    );

    const remaining = await listRecycle(app);
    assert.equal(remaining.total, 2);
    assert.deepEqual(
      remaining.items.map((item) => item.id).sort(),
      [recentTask.id, recentFile.id].sort(),
    );

    const expiredLogs = db
      .prepare("SELECT item_type, item_id, item_title_masked, trigger FROM recycle_purge_log WHERE trigger = 'expired'")
      .all() as Array<{ item_type: string; item_id: string; item_title_masked: string; trigger: string }>;
    assert.equal(expiredLogs.length, 4);
    assert.ok(expiredLogs.some((row) => row.item_id === oldFile.id && row.item_type === 'file'));
    assert.ok(expiredLogs.some((row) => row.item_id === oldTask.id && row.item_type === 'task'));
    assert.equal(expiredLogs.some((row) => row.item_id === recentFile.id), false);
    assert.equal(JSON.stringify(expiredLogs).includes('旧私密任务标题'), false);

    const notificationCount = () =>
      (db
        .prepare("SELECT COUNT(*) AS count FROM notification_log WHERE type = 'recycle_cleanup'")
        .get() as { count: number }).count;
    const logCount = () =>
      (db.prepare('SELECT COUNT(*) AS count FROM recycle_purge_log').get() as { count: number }).count;
    const noticesAfterFirst = notificationCount();
    const logsAfterFirst = logCount();
    assert.equal(noticesAfterFirst, 1);
    const notice = db
      .prepare("SELECT ref_title FROM notification_log WHERE type = 'recycle_cleanup'")
      .get() as { ref_title: string };
    assert.equal(notice.ref_title.includes('旧私密任务标题'), false);
    assert.equal(notice.ref_title.includes('过期订阅'), false);

    // 同日再次运行无过期项：不新增日志或通知
    const second = runRecycleCleanup(db, app.config, { now: new Date('2026-12-21T05:00:00.000Z') });
    assert.equal(second.total, 0);
    assert.equal(notificationCount(), noticesAfterFirst);
    assert.equal(logCount(), logsAfterFirst);
  });
});
