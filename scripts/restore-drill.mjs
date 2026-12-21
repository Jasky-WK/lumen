#!/usr/bin/env node
// 恢复演练：备份 → 停服 → 恢复 → 校验（数据库/任务/订阅/文件实体/孤儿清理），并验证 V0 数据库升级到 V1。
// 用法：pnpm build && node scripts/restore-drill.mjs
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server', 'package.json'));
const Database = require('better-sqlite3');

const port = 8931;
const baseUrl = `http://127.0.0.1:${port}`;
const PASSWORD = 'restore-drill-password';
const serverEntry = path.join(root, 'server', 'dist', 'index.js');
if (!fs.existsSync(serverEntry)) {
  throw new Error('缺少 server/dist/index.js，请先执行 pnpm build');
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function startServer(dataDir) {
  const child = spawn(process.execPath, [serverEntry], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: dataDir,
      TZ: 'Asia/Shanghai',
      LOG_LEVEL: 'error',
      BACKUP_CRON: '0 3 * * *',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  return { child, getStderr: () => stderr };
}

async function waitForHealth(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return await response.json();
    } catch {
      // 服务尚未就绪
    }
    await wait(150);
  }
  throw new Error('等待健康检查超时');
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 3000);
  });
}

function parseSetCookie(response) {
  const list =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
  const cookies = {};
  for (const raw of list) {
    const first = String(raw).split(';')[0] ?? '';
    const index = first.indexOf('=');
    if (index <= 0) continue;
    cookies[first.slice(0, index).trim()] = first.slice(index + 1).trim();
  }
  return cookies;
}

async function api(session, method, url, body, extraHeaders = {}) {
  const headers = { cookie: session.cookie, ...extraHeaders };
  if (!['GET', 'HEAD'].includes(method)) headers['x-csrf-token'] = session.csrfToken;
  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${baseUrl}${url}`, { method, headers, body: payload });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text, headers: response.headers };
}

async function setupAccount() {
  const meResponse = await fetch(`${baseUrl}/api/auth/me`);
  const me = await meResponse.json();
  const csrf = parseSetCookie(meResponse).daydeck_csrf;
  const setupResponse = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `daydeck_csrf=${csrf}`,
      'x-csrf-token': me.csrfToken,
    },
    body: JSON.stringify({ password: PASSWORD, displayName: 'Owner' }),
  });
  assert(setupResponse.status === 201, `设置密码失败：${setupResponse.status}`);
  const session = parseSetCookie(setupResponse).daydeck_session;
  assert(session, '未收到会话 Cookie');
  return {
    csrfToken: me.csrfToken,
    cookie: `daydeck_csrf=${csrf}; daydeck_session=${session}`,
  };
}

async function loginAccount() {
  const meResponse = await fetch(`${baseUrl}/api/auth/me`);
  const me = await meResponse.json();
  const csrf = parseSetCookie(meResponse).daydeck_csrf;
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `daydeck_csrf=${csrf}`,
      'x-csrf-token': me.csrfToken,
    },
    body: JSON.stringify({ password: PASSWORD }),
  });
  assert(loginResponse.status === 200, `登录失败：${loginResponse.status}`);
  const session = parseSetCookie(loginResponse).daydeck_session;
  assert(session, '登录未收到会话 Cookie');
  return {
    csrfToken: me.csrfToken,
    cookie: `daydeck_csrf=${csrf}; daydeck_session=${session}`,
  };
}

function runVerify(dataDir, extraArgs = []) {
  const result = spawnSync(
    process.execPath,
    [path.join(root, 'scripts', 'verify-data.mjs'), '--data-dir', dataDir, ...extraArgs],
    { cwd: root, encoding: 'utf8' },
  );
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    throw new Error(`verify-data 输出无法解析：\n${result.stdout}\n${result.stderr}`);
  }
  return { status: result.status, report };
}

async function restoreDrill() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-restore-'));
  let server = startServer(dataDir);
  try {
    const health = await waitForHealth();
    assert(health.status === 'ok', '初始健康检查失败');
    let session = await setupAccount();

    const taskRes = await api(session, 'POST', '/api/tasks', { title: '备份前任务' });
    assert(taskRes.status === 201, `创建任务失败：${taskRes.status}`);
    const preTaskId = taskRes.json.id;
    const subRes = await api(session, 'POST', '/api/subscriptions', {
      name: '备份前订阅',
      amount: '25',
    });
    assert(subRes.status === 201, `创建订阅失败：${subRes.status}`);

    const fileContent = 'restore-drill-file-content';
    const form = new FormData();
    form.append('file', new Blob([fileContent], { type: 'text/plain' }), 'drill.txt');
    form.append('description', '恢复演练文件');
    const uploadRes = await api(session, 'POST', '/api/files', form);
    assert(uploadRes.status === 201, `上传文件失败：${uploadRes.status} ${uploadRes.text}`);
    const fileId = uploadRes.json.file.id;

    const backupRes = await api(session, 'POST', '/api/data/backup', {});
    assert(backupRes.status === 201, `备份失败：${backupRes.status}`);
    const backupFile = backupRes.json.backup.file;

    // 备份后新增的数据在恢复后应消失
    const postTaskRes = await api(session, 'POST', '/api/tasks', { title: '备份后任务' });
    assert(postTaskRes.status === 201, '创建备份后任务失败');
    const postTaskId = postTaskRes.json.id;

    await stopServer(server.child);

    // 模拟故障与恢复：复制备份替换数据库、删除 WAL/SHM、保留 files/thumbs
    const dbPath = path.join(dataDir, 'lumen.db');
    fs.copyFileSync(path.join(dataDir, 'backups', backupFile), dbPath);
    for (const suffix of ['-wal', '-shm']) {
      fs.rmSync(`${dbPath}${suffix}`, { force: true });
    }
    const orphanPath = path.join(dataDir, 'files', 'orphan-not-in-db.bin');
    fs.writeFileSync(orphanPath, 'orphan');

    const storedRow = new Database(dbPath, { readonly: true })
      .prepare('SELECT stored_name FROM files WHERE id = ?')
      .get(fileId);
    assert(storedRow && storedRow.stored_name, '恢复后的数据库缺少文件记录');
    const storedPath = path.join(dataDir, 'files', storedRow.stored_name);
    assert(fs.existsSync(storedPath), '恢复后实体文件缺失');

    // 1) 缺文件时校验必须失败
    const movedPath = `${storedPath}.moved`;
    fs.renameSync(storedPath, movedPath);
    const missingCheck = runVerify(dataDir);
    assert(missingCheck.status !== 0, '缺文件校验应返回非 0');
    assert(missingCheck.report.missingFiles.length === 1, '未报告缺失文件');
    fs.renameSync(movedPath, storedPath);

    // 2) 带 --clean-orphans 清理孤儿后校验通过
    const orphanCheck = runVerify(dataDir, ['--clean-orphans']);
    assert(orphanCheck.status === 0, `清理孤儿后校验失败：${JSON.stringify(orphanCheck.report.errors)}`);
    assert(orphanCheck.report.ok === true, '校验结果 ok 应为 true');
    assert(orphanCheck.report.cleaned.files.includes('orphan-not-in-db.bin'), '孤儿文件未被清理');
    assert(orphanCheck.report.orphanFiles.length === 0, '清理后仍有孤儿文件');
    assert(fs.existsSync(orphanPath) === false, '孤儿实体文件仍存在');

    // 3) 重启后数据与登录状态校验
    server = startServer(dataDir);
    const restartedHealth = await waitForHealth();
    assert(restartedHealth.status === 'ok', '恢复后健康检查失败');
    assert(restartedHealth.db.migrations.length === 5, '恢复后迁移记录异常');
    session = await loginAccount();
    const tasksRes = await api(session, 'GET', '/api/tasks');
    assert(tasksRes.status === 200, '恢复后读取任务失败');
    const taskIds = tasksRes.json.items.map((item) => item.id);
    assert(taskIds.includes(preTaskId), '备份前任务未恢复');
    assert(!taskIds.includes(postTaskId), '备份后任务未被回滚');
    const subsRes = await api(session, 'GET', '/api/subscriptions');
    assert(
      subsRes.json.items.some((item) => item.name === '备份前订阅'),
      '备份前订阅未恢复',
    );
    const downloadRes = await api(session, 'GET', `/api/files/${fileId}/download`);
    assert(downloadRes.status === 200 && downloadRes.text === fileContent, '恢复后文件下载内容不一致');

    await stopServer(server.child);
    return {
      backupFile,
      restoredTask: preTaskId,
      cleanedOrphans: orphanCheck.report.cleaned.files,
    };
  } finally {
    await stopServer(server.child);
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // 忽略临时目录清理失败
    }
  }
}

async function upgradeDrill() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-upgrade-'));
  let server = null;
  try {
    // 构造 V0 数据库：仅执行 001 + 002，并记录已应用版本，保留 settings/integrations/任务/订阅数据
    fs.mkdirSync(path.join(dataDir, 'files'), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'thumbs'), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
    const dbPath = path.join(dataDir, 'lumen.db');
    const db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
    `);
    for (const file of ['001_init.sql', '002_seed_v0.sql']) {
      db.exec(fs.readFileSync(path.join(root, 'server', 'migrations', file), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(
        file.split('_')[0],
        file,
      );
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('v0_custom_setting', '\"keep-me\"')").run();
    db.prepare("INSERT INTO tasks (id, user_id, title) VALUES ('task_v0_legacy', 'usr_local', 'V0 遗留任务')").run();
    db.prepare(
      "INSERT INTO subscriptions (id, user_id, name, amount_minor) VALUES ('sub_v0_legacy', 'usr_local', 'V0 遗留订阅', 100)",
    ).run();
    db.close();

    server = startServer(dataDir);
    const health = await waitForHealth();
    assert(health.status === 'ok', 'V0 升级后健康检查失败');
    assert(
      JSON.stringify(health.db.migrations) === JSON.stringify(['001', '002', '003', '004', '005']),
      `V0 升级迁移记录异常：${JSON.stringify(health.db.migrations)}`,
    );
    const session = await setupAccount();
    const tasksRes = await api(session, 'GET', '/api/tasks');
    assert(tasksRes.status === 200, '升级后任务接口失败');
    assert(
      tasksRes.json.items.some((item) => item.id === 'task_v0_legacy' && item.title === 'V0 遗留任务'),
      'V0 任务未保留',
    );
    const subsRes = await api(session, 'GET', '/api/subscriptions');
    assert(
      subsRes.json.items.some((item) => item.id === 'sub_v0_legacy'),
      'V0 订阅未保留',
    );
    const newSubRes = await api(session, 'POST', '/api/subscriptions', {
      name: '升级后新订阅',
      amount: '10',
    });
    assert(newSubRes.status === 201, `升级后创建订阅失败：${newSubRes.status}`);
    assert(newSubRes.json.remindDaysBefore === 5, '升级后订阅默认提醒天数应为 5');

    await stopServer(server.child);
    server = null;

    const verify = runVerify(dataDir);
    assert(verify.status === 0, `升级后数据校验失败：${JSON.stringify(verify.report.errors)}`);

    const checkDb = new Database(dbPath, { readonly: true });
    try {
      const setting = checkDb
        .prepare("SELECT value FROM settings WHERE key = 'v0_custom_setting'")
        .get();
      assert(setting && setting.value === '"keep-me"', 'V0 设置未保留');
      const integration = checkDb
        .prepare("SELECT provider, status FROM integrations WHERE provider = 'lumo'")
        .get();
      assert(integration && integration.status === 'reserved', 'V0 Lumo 集成记录未保留');
      const oldSub = checkDb.prepare('SELECT remind_days_before FROM subscriptions WHERE id = ?').get('sub_v0_legacy');
      assert(oldSub && oldSub.remind_days_before === 3, 'V0 订阅已有提醒天数应保持不变');
    } finally {
      checkDb.close();
    }

    return {
      migrations: health.db.migrations,
      preserved: ['settings', 'integrations', 'tasks', 'subscriptions'],
    };
  } finally {
    await stopServer(server?.child);
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // 忽略临时目录清理失败
    }
  }
}

const restoreResult = await restoreDrill();
const upgradeResult = await upgradeDrill();
console.log('Restore drill passed:', JSON.stringify({ restore: restoreResult, upgrade: upgradeResult }, null, 2));
