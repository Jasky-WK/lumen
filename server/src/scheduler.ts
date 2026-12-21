import cron from 'node-cron';
import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from './config.js';
import type { Db } from './db.js';
import { backupDatabase } from './backup.js';
import {
  runOverdueSummary,
  runSubscriptionRenewalReminders,
  runTaskReminders,
} from './reminders.js';

type Stop = () => void;

export function startScheduler(
  db: Db,
  config: AppConfig,
  log: FastifyBaseLogger,
): Stop {
  const tasks: Array<{ stop: () => void }> = [];

  const add = (cronExpr: string, label: string, fn: () => void): void => {
    if (!cron.validate(cronExpr)) {
      log.warn({ cron: cronExpr }, `${label} 不是合法 cron 表达式，跳过调度`);
      return;
    }
    const task = cron.schedule(
      cronExpr,
      () => {
        try {
          fn();
        } catch (error) {
          log.error({ err: error }, `${label} 执行失败`);
        }
      },
      { timezone: config.tz },
    );
    tasks.push(task as unknown as { stop: () => void });
  };

  add(config.backupCron, '每日数据库备份', () => {
    void backupDatabase(db, config)
      .then((result) => log.info({ backup: result }, '每日数据库备份完成'))
      .catch((error: unknown) => log.error({ err: error }, '每日数据库备份失败'));
  });

  add(config.reminderCron, '任务提醒轮询', () => {
    const result = runTaskReminders(db, config);
    if (result.created > 0) {
      log.info({ created: result.created, evaluated: result.evaluated }, '任务提醒已生成');
    }
  });

  add(config.overdueCron, '逾期摘要', () => {
    const result = runOverdueSummary(db, config);
    if (result.created > 0) {
      log.info(
        { created: result.created, overdueCount: result.overdueCount, date: result.date },
        '逾期摘要已生成',
      );
    }
  });

  add(config.renewalCron, '订阅续费提醒', () => {
    const result = runSubscriptionRenewalReminders(db, config);
    if (result.created > 0) {
      log.info({ created: result.created, evaluated: result.evaluated }, '订阅续费提醒已生成');
    }
  });

  add(config.recycleCron, '回收站清理', () => {
    // 回收站 30 天物理清理在 V1-09 接入；此处保留独立调度槽位。
    log.debug('回收站清理 tick（等待 V1-09 清理逻辑）');
  });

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
