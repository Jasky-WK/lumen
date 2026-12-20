import type { FastifyError, FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { listAppliedMigrations, type Db } from '../db.js';
import { isWritable } from '../paths.js';
import { backupDatabase } from '../backup.js';
import { APP_VERSION } from '../version.js';

type HealthRouteOptions = {
  config: AppConfig;
  db: Db;
  startedAt: number;
};

const ErrorResponse = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export async function registerHealthRoutes(
  app: FastifyInstance,
  { config, db, startedAt }: HealthRouteOptions,
): Promise<void> {
  app.get('/api/health', async (_request, reply) => {
    let dbOk = true;
    let migrations: string[] = [];
    try {
      db.prepare('SELECT 1 AS ok').get();
      migrations = listAppliedMigrations(db);
    } catch {
      dbOk = false;
    }
    const storageOk =
      isWritable(config.dataDir) &&
      isWritable(config.filesDir) &&
      isWritable(config.thumbsDir) &&
      isWritable(config.backupsDir);
    const ok = dbOk && storageOk;
    return reply.code(ok ? 200 : 503).send({
      status: ok ? 'ok' : 'degraded',
      service: 'daydeck',
      version: APP_VERSION,
      time: new Date().toISOString(),
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      db: { ok: dbOk, migrations },
      storage: { writable: storageOk },
    });
  });

  app.get('/api', async () => ({
    service: 'daydeck',
    version: APP_VERSION,
    stage: 'V0',
    endpoints: {
      health: 'GET /api/health',
      backup: 'POST /api/data/backup',
    },
  }));

  // V0 调试/运维入口：立即生成一份数据库备份（同日的即时备份使用独立时间戳文件名）。
  app.post('/api/data/backup', async (_request, reply) => {
    try {
      const result = await backupDatabase(db, config, { immediate: true });
      return reply.code(201).send({ backup: result });
    } catch (error) {
      app.log.error({ err: error }, '手动备份失败');
      return reply
        .code(500)
        .send({ error: { code: 'BACKUP_FAILED', message: '数据库备份失败' } });
    }
  });

  app.setErrorHandler<FastifyError>((error, _request, reply) => {
    app.log.error({ err: error }, '未处理的服务端错误');
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    const body = ErrorResponse.parse({
      error: {
        code: error.code ?? 'INTERNAL_ERROR',
        message: status >= 500 ? '服务器内部错误' : error.message,
      },
    });
    return reply.code(status).send(body);
  });
}
