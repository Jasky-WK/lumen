import cron from 'node-cron';
import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { backupDatabase } from './backup.js';

type Stop = () => void;

export function startScheduler(
  db: Db,
  config: AppConfig,
  log: FastifyBaseLogger,
): Stop {
  const tasks: Array<{ stop: () => void }> = [];

  if (!cron.validate(config.backupCron)) {
    log.warn({ cron: config.backupCron }, 'BACKUP_CRON 不是合法 cron 表达式，跳过每日备份');
  } else {
    const backupTask = cron.schedule(
      config.backupCron,
      () => {
        void backupDatabase(db, config)
          .then((result) => log.info({ backup: result }, '每日数据库备份完成'))
          .catch((error: unknown) => log.error({ err: error }, '每日数据库备份失败'));
      },
      { timezone: config.tz },
    );
    tasks.push(backupTask as unknown as { stop: () => void });
  }

  if (!cron.validate(config.reminderCron)) {
    log.warn({ cron: config.reminderCron }, 'REMINDER_CRON 不是合法 cron 表达式，跳过提醒轮询');
  } else {
    // V0 基线仅保留调度骨架；V1 在提醒引擎中接入事件键幂等与通知渠道。
    const reminderTask = cron.schedule(
      config.reminderCron,
      () => {
        log.debug('提醒轮询 tick（V0 骨架，V1 接入提醒引擎）');
      },
      { timezone: config.tz },
    );
    tasks.push(reminderTask as unknown as { stop: () => void });
  }

  return () => {
    for (const task of tasks) {
      try {
        task.stop();
      } catch {
        // 停止过程不影响进程退出
      }
    }
  };
}
