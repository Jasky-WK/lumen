import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import { hash, verify, type Options } from '@node-rs/argon2';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';

const LOCAL_USER_ID = 'usr_local';
const SESSION_COOKIE = 'daydeck_session';
const CSRF_COOKIE = 'daydeck_csrf';
const CSRF_HEADER = 'x-csrf-token';
const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
const SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const LOGIN_WINDOW_MS = 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

export type AuthUser = { id: string; username: string; displayName: string };

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthUser | null;
    authSessionId: string | null;
  }
}

type UserRow = {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
};

type SessionRow = {
  id: string;
  user_id: string;
  token_hash: string;
  created_at: string;
  last_seen_at: string;
  idle_expires_at: string;
  expires_at: string;
  revoked_at: string | null;
  username: string;
  display_name: string;
};

const ARGON_OPTIONS: Options = {
  // 2 = Argon2id（@node-rs/argon2 的 const enum 在 isolatedModules 下不能直接引用）
  algorithm: 2,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};

const SetupBody = z.object({
  password: z.string().min(8, '密码至少 8 个字符').max(128, '密码过长'),
  displayName: z.string().trim().min(1).max(80).optional(),
});

const LoginBody = z.object({
  password: z.string().min(1, '请输入密码').max(128, '密码过长'),
});

const ChangePasswordBody = z.object({
  currentPassword: z.string().min(1, '请输入当前密码').max(128),
  newPassword: z.string().min(8, '新密码至少 8 个字符').max(128, '新密码过长'),
});

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sendError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

function cookieOptions(config: AppConfig) {
  return {
    path: '/',
    sameSite: 'lax' as const,
    secure: config.appUrl.startsWith('https://'),
  };
}

function setSessionCookie(reply: FastifyReply, config: AppConfig, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    ...cookieOptions(config),
    httpOnly: true,
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

function clearSessionCookie(reply: FastifyReply, config: AppConfig): void {
  reply.clearCookie(SESSION_COOKIE, { ...cookieOptions(config), httpOnly: true });
}

function issueCsrfToken(request: FastifyRequest, reply: FastifyReply, config: AppConfig): string {
  const existing = request.cookies[CSRF_COOKIE] ?? '';
  if (existing.length >= 20) return existing;
  const token = crypto.randomBytes(32).toString('base64url');
  reply.setCookie(CSRF_COOKIE, token, {
    ...cookieOptions(config),
    httpOnly: false,
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
  return token;
}

function toAuthUser(row: { id: string; username: string; display_name: string }): AuthUser {
  return { id: row.id, username: row.username, displayName: row.display_name };
}

function getLocalUser(db: Db): UserRow | null {
  const row = db
    .prepare('SELECT id, username, display_name, password_hash FROM users WHERE id = ?')
    .get(LOCAL_USER_ID) as UserRow | undefined;
  return row ?? null;
}

function createSession(db: Db, userId: string): { id: string; token: string } {
  const token = crypto.randomBytes(32).toString('base64url');
  const id = crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, created_at, last_seen_at, idle_expires_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    sha256(token),
    iso(now),
    iso(now),
    iso(now + SESSION_IDLE_MS),
    iso(now + SESSION_MAX_MS),
  );
  return { id, token };
}

function cleanupSessions(db: Db, now = Date.now()): void {
  db.prepare(
    'DELETE FROM sessions WHERE expires_at <= ? OR idle_expires_at <= ? OR revoked_at IS NOT NULL',
  ).run(iso(now), iso(now));
}

function findSession(db: Db, token: string): SessionRow | null {
  const row = db
    .prepare(
      `SELECT s.id, s.user_id, s.token_hash, s.created_at, s.last_seen_at,
              s.idle_expires_at, s.expires_at, s.revoked_at,
              u.username, u.display_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(sha256(token)) as SessionRow | undefined;
  return row ?? null;
}

function touchSession(db: Db, session: SessionRow, now = Date.now()): boolean {
  if (session.revoked_at) return false;
  const expires = Date.parse(session.expires_at);
  const idle = Date.parse(session.idle_expires_at);
  if (!Number.isFinite(expires) || expires <= now) return false;
  if (!Number.isFinite(idle) || idle <= now) return false;
  const nextIdle = Math.min(now + SESSION_IDLE_MS, expires);
  db.prepare('UPDATE sessions SET last_seen_at = ?, idle_expires_at = ? WHERE id = ?').run(
    iso(now),
    iso(nextIdle),
    session.id,
  );
  return true;
}

function parseBody<T>(
  schema: z.ZodType<T>,
  body: unknown,
  reply: FastifyReply,
): T | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '请求参数无效';
    sendError(reply, 400, 'VALIDATION_ERROR', message);
    return null;
  }
  return parsed.data;
}

class LoginRateLimiter {
  private failures = new Map<string, number[]>();

  private recentFailures(key: string, now: number): number[] {
    return (this.failures.get(key) ?? []).filter((at) => now - at < LOGIN_WINDOW_MS);
  }

  /** 返回 null 表示允许本次尝试；返回数字表示需要等待的秒数。 */
  check(key: string, now = Date.now()): number | null {
    const recent = this.recentFailures(key, now);
    this.failures.set(key, recent);
    if (recent.length < LOGIN_MAX_ATTEMPTS) return null;
    const oldest = recent[0] ?? now;
    return Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - oldest)) / 1000));
  }

  recordFailure(key: string, now = Date.now()): void {
    const recent = this.recentFailures(key, now);
    recent.push(now);
    this.failures.set(key, recent);
  }
}

function pathOnly(url: string): string {
  const index = url.indexOf('?');
  return index === -1 ? url : url.slice(0, index);
}

function isPublicApi(method: string, path: string): boolean {
  if (path === '/api/health' || path === '/api') return true;
  if (method === 'GET' && path === '/api/auth/me') return true;
  if (
    method === 'POST' &&
    (path === '/api/auth/setup' || path === '/api/auth/login' || path === '/api/auth/logout')
  ) {
    return true;
  }
  return false;
}

export async function registerAuth(
  app: FastifyInstance,
  { db, config }: { db: Db; config: AppConfig },
): Promise<void> {
  await app.register(fastifyCookie);
  app.decorateRequest('authUser', null);
  app.decorateRequest('authSessionId', null);
  const limiter = new LoginRateLimiter();

  app.addHook('onRequest', async (request, reply) => {
    const path = pathOnly(request.url);
    if (!path.startsWith('/api')) return;

    const token = request.cookies[SESSION_COOKIE] ?? '';
    if (token) {
      const session = findSession(db, token);
      if (session && touchSession(db, session)) {
        request.authUser = toAuthUser({
          id: session.user_id,
          username: session.username,
          display_name: session.display_name,
        });
        request.authSessionId = session.id;
      } else {
        clearSessionCookie(reply, config);
      }
    }

    if (!isPublicApi(request.method, path) && !request.authUser) {
      return sendError(reply, 401, 'UNAUTHENTICATED', '请先登录');
    }

    if (request.method === 'POST' || request.method === 'PUT' || request.method === 'PATCH' || request.method === 'DELETE') {
      const cookieToken = request.cookies[CSRF_COOKIE] ?? '';
      const headerRaw = request.headers[CSRF_HEADER];
      const headerToken = Array.isArray(headerRaw) ? headerRaw[0] ?? '' : headerRaw ?? '';
      if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
        return sendError(reply, 403, 'CSRF_TOKEN_INVALID', 'CSRF 校验失败，请刷新页面后重试');
      }
    }
  });

  app.get('/api/auth/me', async (request, reply) => {
    const csrfToken = issueCsrfToken(request, reply, config);
    const userRow = getLocalUser(db);
    const setupRequired = !userRow?.password_hash;
    return reply.send({
      authenticated: Boolean(request.authUser),
      setupRequired,
      user: request.authUser,
      csrfToken,
    });
  });

  app.post('/api/auth/setup', async (request, reply) => {
    const body = parseBody(SetupBody, request.body, reply);
    if (!body) return;
    const userRow = getLocalUser(db);
    if (!userRow) return sendError(reply, 500, 'USER_MISSING', '默认用户不存在');
    if (userRow.password_hash) {
      return sendError(reply, 409, 'ALREADY_SETUP', '已完成首次设置，请直接登录');
    }
    const passwordHash = await hash(body.password, ARGON_OPTIONS);
    const displayName = body.displayName ?? userRow.display_name;
    db.prepare('UPDATE users SET password_hash = ?, display_name = ? WHERE id = ?').run(
      passwordHash,
      displayName,
      userRow.id,
    );
    cleanupSessions(db);
    const { token } = createSession(db, userRow.id);
    setSessionCookie(reply, config, token);
    const csrfToken = issueCsrfToken(request, reply, config);
    return reply.code(201).send({
      user: { id: userRow.id, username: userRow.username, displayName },
      csrfToken,
    });
  });

  app.post('/api/auth/login', async (request, reply) => {
    const retryAfter = limiter.check(request.ip);
    if (retryAfter !== null) {
      reply.header('Retry-After', String(retryAfter));
      return sendError(reply, 429, 'RATE_LIMITED', `尝试次数过多，请 ${retryAfter} 秒后再试`);
    }
    const body = parseBody(LoginBody, request.body, reply);
    if (!body) return;
    const userRow = getLocalUser(db);
    if (!userRow?.password_hash) {
      return sendError(reply, 409, 'SETUP_REQUIRED', '尚未完成首次密码设置');
    }
    const valid = await verify(userRow.password_hash, body.password, ARGON_OPTIONS).catch(
      () => false,
    );
    if (!valid) {
      limiter.recordFailure(request.ip);
      return sendError(reply, 401, 'INVALID_CREDENTIALS', '密码错误');
    }
    cleanupSessions(db);
    const { token } = createSession(db, userRow.id);
    setSessionCookie(reply, config, token);
    const csrfToken = issueCsrfToken(request, reply, config);
    return reply.send({ user: toAuthUser(userRow), csrfToken });
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.authSessionId) {
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(
        iso(Date.now()),
        request.authSessionId,
      );
    }
    clearSessionCookie(reply, config);
    return reply.code(204).send();
  });

  app.patch('/api/auth/password', async (request, reply) => {
    if (!request.authUser) return sendError(reply, 401, 'UNAUTHENTICATED', '请先登录');
    const body = parseBody(ChangePasswordBody, request.body, reply);
    if (!body) return;
    const userRow = getLocalUser(db);
    if (!userRow?.password_hash) {
      return sendError(reply, 409, 'SETUP_REQUIRED', '尚未完成首次密码设置');
    }
    const valid = await verify(userRow.password_hash, body.currentPassword, ARGON_OPTIONS).catch(
      () => false,
    );
    if (!valid) {
      return sendError(reply, 400, 'INVALID_CURRENT_PASSWORD', '当前密码错误');
    }
    const newHash = await hash(body.newPassword, ARGON_OPTIONS);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, userRow.id);
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
      iso(Date.now()),
      userRow.id,
    );
    const { token } = createSession(db, userRow.id);
    setSessionCookie(reply, config, token);
    const csrfToken = issueCsrfToken(request, reply, config);
    return reply.send({ user: toAuthUser(userRow), csrfToken });
  });
}
