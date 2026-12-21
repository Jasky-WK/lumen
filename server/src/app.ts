import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyBaseLogger } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { AppConfig } from './config.js';
import { openDatabase, type Db } from './db.js';
import { ensureDataDirs } from './paths.js';
import { registerAuth } from './auth.js';
import { registerTaskRoutes } from './tasks.js';
import { registerSubscriptionRoutes } from './subscriptions.js';
import { registerNotificationRoutes } from './notifications.js';
import { registerFileRoutes } from './files.js';
import { registerRecycleRoutes } from './recycle.js';
import { registerNavRoutes } from './nav.js';
import { registerSettingsRoutes } from './settings.js';
import { registerIntegrationRoutes } from './integrations.js';
import { registerHealthRoutes } from './routes/health.js';
import { startScheduler } from './scheduler.js';
import { APP_VERSION } from './version.js';

export type AppContext = {
  app: FastifyInstance;
  db: Db;
  stopScheduler: () => void;
};

export async function buildApp(config: AppConfig): Promise<AppContext> {
  ensureDataDirs(config);
  const db = openDatabase(config);
  const startedAt = Date.now();

  const app = Fastify({
    logger: {
      level: config.logLevel,
      base: { service: 'daydeck', version: APP_VERSION },
    },
    trustProxy: false,
    bodyLimit: 1024 * 1024,
  }) as unknown as FastifyInstance & { log: FastifyBaseLogger };

  await registerAuth(app, { config, db });
  registerTaskRoutes(app, { db, config });
  registerSubscriptionRoutes(app, { db, config });
  registerNotificationRoutes(app, { db, config });
  await registerFileRoutes(app, { db, config });
  registerRecycleRoutes(app, { db, config });
  registerNavRoutes(app, { db });
  registerSettingsRoutes(app, { db, config });
  registerIntegrationRoutes(app, { db });
  await registerHealthRoutes(app, { config, db, startedAt });

  const hasWebBuild = fs.existsSync(path.join(config.webDistDir, 'index.html'));
  if (hasWebBuild) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      prefix: '/',
      index: ['index.html'],
      cacheControl: true,
      maxAge: '1h',
      setHeaders(reply, filePath) {
        if (filePath.endsWith('index.html')) {
          reply.header('Cache-Control', 'no-cache');
        }
      },
    });
  }

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api')) {
      return reply
        .code(404)
        .send({ error: { code: 'NOT_FOUND', message: '接口不存在' } });
    }
    if (hasWebBuild && request.method === 'GET') {
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    }
    return reply
      .code(200)
      .send({
        service: 'daydeck',
        version: APP_VERSION,
        stage: 'V0',
        message: '前端尚未构建（web/dist 不存在）。开发模式请访问 Vite dev server。',
      });
  });

  const stopScheduler = startScheduler(db, config, app.log as unknown as FastifyBaseLogger);

  app.addHook('onClose', async () => {
    stopScheduler();
    db.close();
  });

  return { app, db, stopScheduler };
}
