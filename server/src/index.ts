import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { APP_VERSION } from './version.js';

async function main(): Promise<void> {
  const config = loadConfig();
  // 让进程内的日期/日志与单用户时区保持一致（编排层通常也会注入 TZ）。
  process.env.TZ = config.tz;

  const { app } = await buildApp(config);
  try {
    await app.listen({ host: config.host, port: config.port });
    app.log.info(
      { port: config.port, host: config.host, dataDir: config.dataDir, version: APP_VERSION },
      'Daydeck 已启动',
    );
  } catch (error) {
    app.log.error({ err: error }, 'Daydeck 启动失败');
    process.exit(1);
  }

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, '收到退出信号，正在关闭');
    void app
      .close()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        app.log.error({ err: error }, '关闭失败');
        process.exit(1);
      });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
