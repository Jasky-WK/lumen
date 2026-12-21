#!/usr/bin/env node
// 冒烟测试：构建产物启动、健康检查、数据库迁移、备份接口与“重启后数据仍在 /data”验证。
// 用法：pnpm build && pnpm test:smoke
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daydeck-smoke-'));
const port = 8926;
const baseUrl = `http://127.0.0.1:${port}`;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startServer() {
  const child = spawn(process.execPath, ['server/dist/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: dataDir,
      TZ: 'Asia/Shanghai',
      LOG_LEVEL: 'error',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  return { child, getStderr: () => stderr };
}

async function waitForHealth(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return await response.json();
    } catch {
      // 服务尚未就绪
    }
    await wait(200);
  }
  throw new Error('等待健康检查超时');
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  await new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 3000);
  });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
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

async function setupSmokeAccount() {
  const meResponse = await fetch(`${baseUrl}/api/auth/me`);
  assert(meResponse.status === 200, 'GET /api/auth/me 异常');
  const me = await meResponse.json();
  const csrfCookie = parseSetCookie(meResponse).daydeck_csrf;
  assert(csrfCookie, '未收到 CSRF Cookie');
  const setupResponse = await fetch(`${baseUrl}/api/auth/setup`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: `daydeck_csrf=${csrfCookie}`,
      'x-csrf-token': me.csrfToken,
    },
    body: JSON.stringify({ password: 'smoke-test-password', displayName: 'Owner' }),
  });
  assert(setupResponse.status === 201, `首次设置状态码异常：${setupResponse.status}`);
  const sessionCookie = parseSetCookie(setupResponse).daydeck_session;
  assert(sessionCookie, '未收到会话 Cookie');
  return {
    csrfToken: me.csrfToken,
    cookie: `daydeck_csrf=${csrfCookie}; daydeck_session=${sessionCookie}`,
  };
}

let server = startServer();
try {
  const health = await waitForHealth();
  assert(health.status === 'ok', `健康检查状态异常：${JSON.stringify(health)}`);
  assert(health.service === 'daydeck', 'service 字段不正确');
  assert(health.db.ok === true, '数据库不可用');
  assert(
    health.db.migrations.includes('001') &&
      health.db.migrations.includes('002') &&
      health.db.migrations.includes('003') &&
      health.db.migrations.includes('004') &&
      health.db.migrations.includes('005'),
    '迁移未完整执行',
  );
  assert(health.storage.writable === true, '数据目录不可写');

  const auth = await setupSmokeAccount();
  const backupResponse = await fetch(`${baseUrl}/api/data/backup`, {
    method: 'POST',
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
  });
  assert(backupResponse.status === 201, `备份接口状态码异常：${backupResponse.status}`);
  const backupPayload = await backupResponse.json();
  const backupPath = path.join(dataDir, 'backups', backupPayload.backup.file);
  assert(fs.existsSync(backupPath), '备份文件未生成');
  assert(fs.statSync(dataDir).isDirectory(), '数据目录不存在');

  const dbPath = path.join(dataDir, 'lumen.db');
  assert(fs.existsSync(dbPath), 'SQLite 数据库文件未创建');

  // 重启并复用同一 DATA_DIR，验证 /data 持久化与迁移幂等
  await stopServer(server.child);
  server = startServer();
  const healthAfterRestart = await waitForHealth();
  assert(healthAfterRestart.status === 'ok', '重启后健康检查失败');
  assert(healthAfterRestart.db.migrations.length === 5, '迁移被重复执行或缺失');

  console.log('Smoke test passed:', {
    service: health.service,
    version: health.version,
    migrations: healthAfterRestart.db.migrations,
    backup: backupPayload.backup.file,
    dataDir,
  });
} catch (error) {
  console.error('Smoke test failed:', error);
  console.error(server.getStderr());
  process.exitCode = 1;
} finally {
  await stopServer(server.child);
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // 忽略临时目录清理失败
  }
}
