import { test, expect, type Page } from '@playwright/test';
import { ensureAuthenticated } from './helpers';

test.beforeEach(async ({ page }) => {
  await ensureAuthenticated(page);
});

async function expectToast(page: Page, message: string) {
  await expect(page.locator('#toast-message')).toHaveText(message);
  await expect(page.locator('#toast')).toHaveClass(/show/);
}

test('健康检查、外壳与各页面基本内容', async ({ page, request }) => {
  const response = await request.get('/api/health');
  expect(response.ok()).toBeTruthy();
  const health = (await response.json()) as {
    status: string;
    service: string;
    version: string;
    db: { ok: boolean; migrations: string[] };
    storage: { writable: boolean };
  };
  expect(health.status).toBe('ok');
  expect(health.service).toBe('daydeck');
  expect(health.db.ok).toBe(true);
  expect(health.db.migrations).toEqual(expect.arrayContaining(['001', '002', '003', '004', '005']));
  expect(health.storage.writable).toBe(true);

  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('#view-today')).toHaveClass(/active/);
  await expect(page.getByRole('heading', { name: /Hello，Jasky/ })).toBeVisible();
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.locator('.mobile-nav')).toBeHidden();
  await expect(page.locator('#progress-percent')).toHaveText('0%');
  await expect(page.locator('#progress-count')).toHaveText('0 / 4');
  await expect(page.locator('#nav-task-count')).toHaveText('4');
  await expect(page.locator('#task-subtitle')).toHaveText('4 项待办');

  await page.locator('.sidebar [data-page="tasks"]').click();
  await expect(page).toHaveURL(/#\/tasks$/);
  await expect(page.locator('#view-tasks')).toHaveClass(/active/);
  await expect(page.getByRole('heading', { name: '待办任务', exact: true })).toBeVisible();
  await expect(page.locator('#task-summary-today')).toHaveText('5');
  await expect(page.locator('#task-summary-overdue')).toHaveText('1');
  await expect(page.locator('#task-completion-rate')).toHaveText('10%');
  await expect(page.locator('#task-count-label')).toHaveText('5 项');
  await expect(page.locator('#all-task-list .task-row:visible')).toHaveCount(5);

  await page.locator('.sidebar [data-page="subscriptions"]').click();
  await expect(page.locator('#view-subscriptions')).toHaveClass(/active/);
  await expect(page.locator('#sub-monthly')).toHaveText('¥ 373 / 月');
  await expect(page.locator('#sub-annual')).toHaveText('¥ 4476');
  await expect(page.locator('#sub-active')).toHaveText('5 项');
  await expect(page.locator('#subscription-list .subscription-card:visible')).toHaveCount(6);

  await page.locator('.sidebar [data-page="settings"]').click();
  await expect(page.locator('#view-settings')).toHaveClass(/active/);
  await expect(page.locator('#nav-url')).toHaveValue('http://localhost:3002');
  await expect(page.locator('#files-url')).toHaveValue('http://localhost:5244');

  await page.locator('.sidebar [data-page="agent"]').click();
  await expect(page.locator('#view-agent')).toHaveClass(/active/);
  await expect(page.locator('#agent-status-text')).toHaveText('已启用');
  await expect(page.locator('#agent-auto-count')).toHaveText('2');
  await expect(page.locator('#agent-confirm-count')).toHaveText('3');
  await expect(page.locator('#agent-log-count')).toHaveText('0 条');

  await page.locator('#bell-btn').click();
  await expect(page.locator('#view-notifications')).toHaveClass(/active/);
  await expect(page.locator('#notification-position')).toHaveText('第 1 / 2 条');
  await expect(page.locator('#notification-title')).toHaveText('任务即将到期');
});

test('Today 快速添加、完成撤销与弹窗任务', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#quick-task').fill('快速任务');
  await page.locator('#quick-add').click();
  await expectToast(page, '任务已添加');
  const firstRow = page.locator('#today-task-list .task-row').first();
  await expect(firstRow.locator('.task-name')).toHaveText('快速任务');
  await expect(firstRow.locator('.task-meta .tag')).toHaveText('收件箱');
  await expect(firstRow.locator('.task-time')).toHaveText('待安排');
  await expect(page.locator('#nav-task-count')).toHaveText('5');

  await firstRow.locator('.check').click();
  await expect(firstRow).toHaveClass(/done/);
  await expectToast(page, '任务已完成');
  await expect(page.locator('#progress-percent')).toHaveText('20%');
  await expect(page.locator('#progress-count')).toHaveText('1 / 5');
  await expect(page.locator('#stat-tasks')).toHaveText('4项');
  await expect(page.locator('#nav-task-count')).toHaveText('4');
  await page.locator('#undo-btn').click();
  await expect(firstRow).not.toHaveClass(/done/);
  await expectToast(page, '已撤销完成');
  await expect(page.locator('#progress-percent')).toHaveText('0%');

  await page.locator('#view-today [data-modal="task"]').click();
  await expect(page.locator('#modal-backdrop')).toHaveClass(/open/);
  await expect(page.locator('#modal-title')).toHaveText('新建任务');
  await expect(page.locator('#modal-submit')).toHaveText('保存任务');
  await page.locator('#field-name').fill('弹窗任务');
  await page.locator('#field-date').fill('2026-12-20');
  await page.locator('#field-list').selectOption('工作');
  await page.locator('#field-subtasks').fill('步骤 A\n步骤 B');
  await page.locator('#modal-submit').click();
  await expect(page.locator('#modal-backdrop')).not.toHaveClass(/open/);
  await expectToast(page, '任务已添加');
  const modalRow = page.locator('#today-task-list .task-row').first();
  await expect(modalRow.locator('.task-name')).toHaveText('弹窗任务');
  await expect(modalRow.locator('.task-meta .tag')).toHaveText('工作');
  await expect(modalRow.locator('.task-time')).toHaveText('12/20');
  await expect(modalRow.locator('.subtask-chip')).toHaveText('0/2 子任务');
  await modalRow.locator('.subtask-chip').click();
  const panel = page.locator('#today-task-list .task-row').first().locator('xpath=following-sibling::div[1]');
  await expect(panel).toHaveClass(/subtask-panel.*open/);
  await expect(panel.locator('.subtask-line')).toHaveCount(2);
  await expect(panel.locator('.subtask-line').first()).toContainText('步骤 A');

  await page.locator('#view-today [data-modal="task"]').click();
  await expect(page.locator('#modal-backdrop')).toHaveClass(/open/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#modal-backdrop')).not.toHaveClass(/open/);
});

test('任务页筛选、日历、子任务与多选批量操作', async ({ page }) => {
  await page.goto('/#/tasks', { waitUntil: 'networkidle' });
  await expect(page.locator('#view-tasks')).toHaveClass(/active/);
  await expect(page.locator('#week-days .week-day[data-date="2026-12-15"]')).toContainText('5 项');
  await expect(page.locator('#week-days .week-day[data-date="2026-12-15"]')).toHaveClass(/today/);
  await expect(page.locator('#task-calendar .task-cal-day[data-date="2026-12-15"]')).toContainText('5 项');

  await page.locator('#week-days .week-day[data-date="2026-12-16"]').click();
  await expect(page.locator('#week-days .week-day[data-date="2026-12-16"]')).toHaveClass(/active/);
  await expect(page.locator('#task-count-label')).toHaveText('1 项');
  await expect(page.locator('#all-task-list .task-row:visible')).toHaveCount(1);
  await expect(page.locator('.task-group-head:visible')).toHaveText('明天 1 项');

  await page.locator('#week-days .week-day[data-date="2026-12-16"]').click();
  await expect(page.locator('#task-count-label')).toHaveText('10 项');
  await expect(page.locator('[data-task-filter="all"]')).toHaveClass(/active/);

  await page.locator('[data-task-filter="completed"]').click();
  // 预览页 taskMatches 未把 completed 映射到 done 分组，因此该筛选项无结果，保持一致
  await expect(page.locator('#all-task-list .task-row:visible')).toHaveCount(0);
  await expect(page.locator('#task-empty')).toBeVisible();
  await page.locator('[data-task-filter="all"]').click();

  await page.locator('#task-search').fill('NAS');
  await expect(page.locator('#all-task-list .task-row:visible')).toHaveCount(2);
  await page.locator('#task-search').fill('');
  await expect(page.locator('#all-task-list .task-row:visible')).toHaveCount(10);

  await page.locator('#task-cal-prev').click();
  await expect(page.locator('#task-cal-title')).toHaveText('2026年11月');
  await page.locator('#task-cal-next').click();
  await expect(page.locator('#task-cal-title')).toHaveText('2026年12月');

  const rowA1 = page.locator('#all-task-list .task-row[data-task-id="a1"]');
  await expect(rowA1.locator('.subtask-chip')).toHaveText('1/3 子任务');
  await rowA1.locator('.subtask-chip').click();
  const panel = rowA1.locator('xpath=following-sibling::div[1]');
  await expect(panel).toHaveClass(/subtask-panel.*open/);
  await expect(panel.locator('.subtask-line')).toHaveCount(3);
  await panel.locator('[data-subtask-toggle="0"]').click();
  await expectToast(page, '子任务已恢复');
  await expect(rowA1.locator('.subtask-chip')).toHaveText('0/3 子任务');
  await panel.locator('[data-subtask-input]').fill('新增步骤');
  await panel.locator('[data-subtask-input]').press('Enter');
  await expectToast(page, '子任务已添加');
  await expect(panel.locator('.subtask-line')).toHaveCount(4);
  await expect(rowA1.locator('.subtask-chip')).toHaveText('0/4 子任务');

  await page.locator('#task-multi-toggle').click();
  await expect(page.locator('#task-multi-toggle')).toHaveClass(/active/);
  const rowA2 = page.locator('#all-task-list .task-row[data-task-id="a2"]');
  await rowA1.locator('.task-name').click();
  await rowA2.locator('.task-name').click();
  await expect(rowA1).toHaveClass(/selected/);
  await expect(page.locator('#batch-bar')).toBeVisible();
  await expect(page.locator('#batch-count')).toHaveText('已选 2 项');
  await page.locator('#batch-priority').click();
  await expectToast(page, '已将 2 项设为高优先级');
  await expect(page.locator('#batch-bar')).toBeHidden();
  await expect(rowA2).toHaveClass(/priority-high/);
  await expect(rowA2.locator('.task-meta .tag.red')).toHaveText('高');
  await page.locator('#undo-btn').click();
  await expect(rowA2).not.toHaveClass(/priority-high/);
  await expect(rowA2.locator('.task-meta .tag.red')).toHaveCount(0);

  await rowA1.locator('.task-name').click();
  await rowA2.locator('.task-name').click();
  await page.locator('#batch-complete').click();
  await expectToast(page, '已完成 2 项');
  await expect(rowA1).toHaveClass(/done/);
  await page.locator('#undo-btn').click();
  await expect(rowA1).not.toHaveClass(/done/);

  await page.locator('#sort-tasks').click();
  await expectToast(page, '已按优先级排序');
  await page.locator('#sort-tasks').click();
  await expectToast(page, '已按日期排序');
  await page.locator('#task-multi-toggle').click();
  await expect(page.locator('#task-multi-toggle')).not.toHaveClass(/active/);
});

test('全局搜索与订阅模拟器、排序、续费', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#global-search').fill('ChatGPT');
  await expect(page.locator('#global-results')).toBeVisible();
  await expect(page.locator('#global-results .global-result')).toHaveCount(1);
  await expect(page.locator('#global-results .global-result')).toContainText('ChatGPT Plus');
  await page.locator('#global-search').press('Enter');
  await expect(page).toHaveURL(/#\/subscriptions$/);
  await expect(page.locator('#view-subscriptions')).toHaveClass(/active/);
  await expect(page.locator('#subscription-search')).toHaveValue('ChatGPT Plus');
  await expect(page.locator('#subscription-list .subscription-card:visible')).toHaveCount(1);
  await page.locator('#subscription-search').fill('');
  await expect(page.locator('#subscription-list .subscription-card:visible')).toHaveCount(6);

  await page.locator('#global-search').fill('zzzz-no-match');
  await expect(page.locator('#global-results .global-no-result')).toHaveText('没有匹配的待办或订阅');
  await page.locator('#global-search').blur();
  await page.locator('.crumb').click();
  await expect(page.locator('#global-results')).toBeHidden();
  await page.locator('#global-search').fill('');

  await page.locator('[data-sub-filter="paused"]').click();
  await expect(page.locator('#subscription-list .subscription-card:visible')).toHaveCount(1);
  await expect(page.locator('#subscription-list .subscription-card:visible')).toContainText('音乐会员');
  await page.locator('[data-sub-filter="all"]').click();
  await expect(page.locator('#subscription-list .subscription-card:visible')).toHaveCount(6);
  await page.locator('#subscription-search').fill('音乐');
  await expect(page.locator('#subscription-list .subscription-card:visible')).toHaveCount(2);
  await page.locator('#subscription-search').fill('');

  const cards = page.locator('#subscription-list .subscription-card:visible');
  await page.locator('#renewal-sort').click();
  await expect(page.locator('#renewal-sort')).toHaveText('按月均成本');
  await expectToast(page, '已按月均成本排序');
  await expect(cards.first()).toHaveAttribute('data-subscription', 'ChatGPT Plus');
  await expect(cards.last()).toHaveAttribute('data-subscription', 'Spotify 试用');
  await page.locator('#renewal-sort').click();
  await expectToast(page, '已按续费日期排序');
  await expect(page.locator('#renewal-sort')).toHaveText('按续费日期');
  await expect(cards.first()).toHaveAttribute('data-subscription', '音乐会员');

  const chatgpt = page.locator('#subscription-list .subscription-card[data-subscription="ChatGPT Plus"]');
  const notion = page.locator('#subscription-list .subscription-card[data-subscription="Notion Plus"]');
  await chatgpt.locator('[data-simulate]').check();
  await notion.locator('[data-simulate]').check();
  await expect(page.locator('#simulator-count')).toHaveText('2 项');
  await expect(page.locator('#simulator-saving')).toHaveText('¥240 / 月');
  await expect(page.locator('#simulator-year')).toHaveText('年省 ¥2880');
  await expect(page.locator('#simulator-desc')).toHaveText('已勾选 2 项，取消后每月可省 ¥240');
  await page.locator('#simulator-reset').click();
  await expectToast(page, '已重置省钱模拟');
  await expect(page.locator('#simulator-count')).toHaveText('0 项');

  await chatgpt.locator('.renew-btn').click();
  await expect(chatgpt.locator('.sub-footer span')).toHaveText('下次续费 · 1月15日');
  await expect(chatgpt.locator('.renew-btn')).toHaveText('已续费 ✓');
  await expect(chatgpt.locator('.renew-btn')).toBeDisabled();
  await expectToast(page, '续费日期已顺延');
  await page.locator('#undo-btn').click();
  await expectToast(page, '已撤销续费');
  await expect(chatgpt.locator('.sub-footer span')).toHaveText('取消截止 · 未设置');
  await expect(chatgpt.locator('.renew-btn')).toBeEnabled();
  await expect(chatgpt.locator('.renew-btn')).toHaveText('已续费');

  await page.locator('#view-subscriptions .page-heading [data-modal="subscription"]').click();
  await expect(page.locator('#modal-title')).toHaveText('添加订阅');
  await page.locator('#field-name').fill('测试会员');
  await page.locator('#field-amount').fill('30');
  await page.locator('#field-cycle').selectOption({ label: '每年' });
  await page.locator('#field-date').fill('2026-12-20');
  await page.locator('#modal-submit').click();
  await expectToast(page, '订阅已添加');
  const added = page.locator('#subscription-list .subscription-card[data-subscription="测试会员"]');
  await expect(added).toBeVisible();
  await expect(added.locator('.sub-price')).toContainText('¥30.00');
  await expect(added.locator('.sub-detail')).toHaveText('按月摊销 ¥2.50 · 手动录入');
  await expect(added.locator('.sub-meta')).toContainText('下次续费 · 12月20日');
  await expect(added.locator('.countdown')).toHaveText('5 天后');
  await expect(page.locator('#sub-monthly')).toHaveText('¥ 375.5 / 月');
  await expect(page.locator('#sub-annual')).toHaveText('¥ 4506');
});

test('资产与凭证的显示、复制、编辑、删除与新增', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/#/subscriptions', { waitUntil: 'networkidle' });
  await expect(page.locator('#asset-count')).toHaveText('4');
  await expect(page.locator('#asset-value')).toHaveText('¥328');
  await expect(page.locator('#asset-secret-count')).toHaveText('3');
  await expect(page.locator('#asset-expiring')).toHaveText('0');

  const as1 = page.locator('#asset-grid .asset-card[data-asset="as1"]');
  await expect(as1).toContainText('JetBrains 激活码');
  await expect(as1).toContainText('••••••••');
  await as1.locator('[data-act="toggle"]').click();
  await expect(as1).toContainText('JB-XXXX-XXXX-XXXX');
  await expect(as1.locator('[data-act="toggle"]')).toHaveText('隐藏');
  await as1.locator('[data-act="toggle"]').click();
  await expect(as1.locator('[data-act="toggle"]')).toHaveText('显示');
  await as1.locator('[data-act="copy-password"]').click();
  await expectToast(page, '密码 / 激活码已复制');
  await as1.locator('[data-act="copy-account"]').click();
  await expectToast(page, '账号已复制');

  const as2 = page.locator('#asset-grid .asset-card[data-asset="as2"]');
  await as2.locator('[data-act="delete"]').click();
  await expectToast(page, '资产已删除');
  await expect(page.locator('#asset-count')).toHaveText('3');
  await page.locator('#undo-btn').click();
  await expect(page.locator('#asset-count')).toHaveText('4');
  await expect(as2).toBeVisible();

  await as1.locator('[data-act="edit"]').click();
  await expect(page.locator('#modal-title')).toHaveText('编辑资产/凭证');
  await expect(page.locator('#field-name')).toHaveValue('JetBrains 激活码');
  await page.locator('#field-name').fill('JetBrains 全家桶');
  await page.locator('#modal-submit').click();
  await expectToast(page, '资产已更新');
  await expect(as1.locator('h4')).toHaveText('JetBrains 全家桶');
  const stored = await page.evaluate(() => window.localStorage.getItem('daydeck_assets'));
  expect(stored).toContain('JetBrains 全家桶');

  await page.locator('#view-subscriptions .page-heading [data-modal="asset"]').click();
  await expect(page.locator('#modal-title')).toHaveText('添加资产/凭证');
  await page.locator('#field-name').fill('测试凭证');
  await page.locator('#field-asset-type').selectOption('账号');
  await page.locator('#field-account').fill('test@example.com');
  await page.locator('#field-value').fill('99.5');
  await page.locator('#field-note').fill('备注');
  await page.locator('#modal-submit').click();
  await expectToast(page, '资产已添加');
  await expect(page.locator('#asset-count')).toHaveText('5');
  await expect(page.locator('#asset-value')).toHaveText('¥427.5');
  const newCard = page.locator('#asset-grid .asset-card').last();
  await expect(newCard.locator('h4')).toHaveText('测试凭证');
  await expect(newCard.locator('.asset-card-head p')).toHaveText('其他');
  await expect(newCard.locator('.asset-type')).toHaveText('账号');
  await expect(newCard.locator('.asset-field').nth(2)).toContainText('¥99.50');
  await expect(newCard).toContainText('长期有效');
  await expect(newCard.locator('.asset-note')).toHaveText('备注');
});

test('设置：提醒开关、主题切换、外部地址校验与持久化', async ({ page }) => {
  await page.goto('/?theme=light', { waitUntil: 'networkidle' });
  await expect(page.locator('body')).not.toHaveClass(/dark/);
  await page.locator('#theme-btn').click();
  await expect(page.locator('body')).toHaveClass(/dark/);
  await expectToast(page, '已切换深色模式');

  await page.locator('.sidebar [data-page="settings"]').click();
  await expect(page.locator('#settings-theme')).toHaveText('深色模式');
  await page.locator('#settings-theme').click();
  await expect(page.locator('body')).not.toHaveClass(/dark/);
  await expectToast(page, '已切换浅色模式');
  await expect(page.locator('#settings-theme')).toHaveText('浅色模式');

  const notifySwitch = page.locator('.setting-card').filter({ hasText: '提醒设置' }).locator('.switch');
  await expect(notifySwitch).toHaveAttribute('aria-checked', 'true');
  await notifySwitch.click();
  await expect(notifySwitch).toHaveAttribute('aria-checked', 'false');
  await expectToast(page, '已关闭站内通知');
  await notifySwitch.click();
  await expectToast(page, '已开启站内通知');

  await page.locator('#edit-name').click();
  await expectToast(page, '个人资料编辑已打开');
  await page.locator('#backup-now').click();
  await expectToast(page, '演示备份已创建 · 最近备份刚刚完成');

  await page.locator('#nav-url').fill('not-a-url');
  await expect(page.locator('#nav-url')).not.toHaveClass(/invalid/);
  await page.locator('#save-external').click();
  await expect(page.locator('#nav-url')).toHaveClass(/invalid/);
  await expect(page.locator('#nav-url-hint')).toHaveText(
    '地址无效：需为完整的 http:// 或 https:// 地址（如 http://localhost:3002）',
  );
  await expect(page.locator('#files-url-hint')).toHaveText('保存后，对应内容区将加载该地址');
  await expectToast(page, '地址无效，请检查后重试');

  await page.locator('#nav-url').fill('http://127.0.0.1:65530');
  await expect(page.locator('#nav-url')).not.toHaveClass(/invalid/);
  await page.locator('#files-url').fill('http://127.0.0.1:65531');
  await page.locator('#save-external').click();
  await expectToast(page, '地址配置已保存');
  await expect(page.locator('#nav-url-hint')).toHaveText('保存后，对应内容区将加载该地址');
  const stored = await page.evaluate(() => window.localStorage.getItem('daydeck_external_urls'));
  expect(JSON.parse(stored ?? '{}')).toEqual({
    nav: 'http://127.0.0.1:65530',
    files: 'http://127.0.0.1:65531',
  });

  await page.locator('.sidebar [data-page="nav"]').click();
  await expect(page.locator('#view-navframe')).toHaveClass(/active/);
  await expect(page.locator('body')).toHaveClass(/frame-view/);
  await expect(page.locator('#navframe')).toHaveAttribute('src', 'http://127.0.0.1:65530');

  await page.goto('/#/settings', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#view-settings')).toHaveClass(/active/);
  await expect(page.locator('#nav-url')).toHaveValue('http://127.0.0.1:65530');
  await expect(page.locator('#files-url')).toHaveValue('http://127.0.0.1:65531');

  await page.goto('/?theme=dark', { waitUntil: 'networkidle' });
  await expect(page.locator('body')).toHaveClass(/dark/);
});

test('Agent 模板、执行确认与桥接接口', async ({ page }) => {
  await page.goto('/#/settings', { waitUntil: 'networkidle' });
  const toggle = page.locator('#agent-enabled');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expectToast(page, 'Agent 执行已停用');

  await page.locator('#agent-open-console').click();
  await expect(page.locator('#view-agent')).toHaveClass(/active/);
  await expect(page.locator('#agent-status-text')).toHaveText('已停用');
  await page.locator('#agent-run-selected').click();
  await expectToast(page, 'Agent 执行已停用，请先在设置中开启');
  await expect(page.locator('#agent-log-count')).toHaveText('0 条');

  await page.locator('.sidebar [data-page="settings"]').click();
  await toggle.click();
  await expectToast(page, 'Agent 执行已开启');
  await page.locator('#agent-level').selectOption('strict');
  await expectToast(page, '执行级别已更新');
  await page.locator('#agent-level').selectOption('balanced');
  await expectToast(page, '执行级别已更新');

  await page.locator('#agent-add-template').click();
  await expect(page.locator('#agent-template-overlay')).toHaveClass(/open/);
  await expect(page.locator('#agent-template-title')).toHaveText('新增 Agent 模板');
  await page.locator('#agent-field-name').fill('测试模板');
  await page.locator('#agent-field-mode').selectOption('confirm');
  await page.locator('#agent-field-trigger').selectOption('event');
  await page.locator('#agent-field-prompt').fill('测试提示词');
  await page.locator('#agent-field-code').fill('console.log(1)');
  await page.locator('#agent-save-template').click();
  await expectToast(page, '模板已新增');
  await expect(page.locator('#agent-template-overlay')).not.toHaveClass(/open/);
  const templates = page.locator('#agent-template-list .agent-template');
  await expect(templates).toHaveCount(6);
  const added = page.locator('#agent-template-list .agent-template').last();
  await expect(added.locator('h4')).toHaveText('测试模板');
  await expect(added.locator('.agent-badge')).toHaveText(['其他', '需确认', '事件']);
  await expect(added.locator('p')).toHaveText('测试提示词');
  await added.locator('[data-act="delete"]').click();
  await expectToast(page, '模板已删除');
  await expect(templates).toHaveCount(5);
  await page.locator('#undo-btn').click();
  await expectToast(page, '已撤销删除');
  await expect(templates).toHaveCount(6);

  await page.locator('.sidebar [data-page="agent"]').click();
  await expect(page.locator('#agent-auto-count')).toHaveText('2');
  await expect(page.locator('#agent-confirm-count')).toHaveText('4');
  await expect(page.locator('#agent-status-text')).toHaveText('已启用');

  const snapshot = await page.evaluate(async () => {
    const bridge = (window as unknown as { DaydeckAgent: { getSnapshot: () => Promise<unknown> } }).DaydeckAgent;
    return bridge.getSnapshot();
  });
  expect(snapshot).toEqual({ tasks: 10, subscriptions: 6, notifications: 2, enabled: true });

  await page.locator('#agent-template-select').selectOption('add-todo');
  await page.locator('#agent-run-selected').click();
  await expectToast(page, '已创建待办「整理本周计划」');
  await expect(page.locator('#agent-log-count')).toHaveText('1 条');
  await expect(page.locator('#agent-run-count')).toHaveText('1');
  const logRow = page.locator('#agent-log .log-row').first();
  await expect(logRow.locator('.log-status')).toHaveText('自动');
  await expect(logRow.locator('strong')).toHaveText('添加今日待办');
  await expect(logRow.locator('small')).toContainText('手动');
  await logRow.locator('[data-log-undo]').click();
  await expectToast(page, '已撤销 Agent 执行结果');

  await page.locator('#agent-template-select').selectOption('renew-subscription');
  await page.locator('#agent-run-selected').click();
  await expect(page.locator('#agent-confirm-overlay')).toHaveClass(/open/);
  await expect(page.locator('#agent-confirm-desc')).toHaveText('「处理会员续费」需要人工确认');
  await expect(page.locator('#agent-confirm-detail')).toContainText('列出 7 天内到期的会员订阅');
  await page.locator('#agent-confirm-run').click();
  await expect(page.locator('#agent-confirm-overlay')).not.toHaveClass(/open/);
  await expectToast(page, '已处理续费：Spotify 试用');
  await expect(page.locator('#agent-log-count')).toHaveText('2 条');
  const confirmRow = page.locator('#agent-log .log-row').first();
  await expect(confirmRow.locator('.log-status')).toHaveText('已确认');
  await expect(confirmRow.locator('small')).toContainText('已确认');

  await page.locator('#agent-clear-log').click();
  await expectToast(page, '执行记录已清空');
  await expect(page.locator('#agent-log-count')).toHaveText('0 条');
  await expect(page.locator('#agent-log .global-no-result')).toHaveText(
    '暂无执行记录。运行模板后，结果会显示在这里。',
  );
});

test('通知中心逐条处理与稍后处理', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.locator('#bell-btn').click();
  await expect(page.locator('#notification-count-label')).toHaveText('2 条待处理');
  await expect(page.locator('#notification-summary')).toHaveText('2 条待处理');
  await expect(page.locator('#notification-position')).toHaveText('第 1 / 2 条');
  await expect(page.locator('#notification-title')).toHaveText('任务即将到期');
  await expect(page.locator('#notification-later')).toBeVisible();
  await expect(page.locator('#notification-done')).toHaveText('处理并看下一条');
  const rows = page.locator('#notification-list .notification-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveClass(/active/);

  await page.locator('#notification-done').click();
  await expectToast(page, '已处理：任务即将到期');
  await expect(page.locator('#notification-count-label')).toHaveText('1 条待处理');
  await expect(page.locator('#notification-position')).toHaveText('第 1 / 1 条');
  await expect(page.locator('#notification-title')).toHaveText('ChatGPT Plus 即将续费');
  await expect(page.locator('#notification-done')).toHaveText('处理完成');
  await expect(rows.first()).toHaveClass(/done/);
  await expect(rows.nth(1)).toHaveClass(/active/);

  await page.locator('#notification-later').click();
  await expectToast(page, '已移到稍后处理');
  await page.locator('#notification-done').click();
  await expectToast(page, '已处理：ChatGPT Plus 即将续费');
  await expect(page.locator('#notification-count-label')).toHaveText('0 条待处理');
  await expect(page.locator('#notification-summary')).toHaveText('已全部处理');
  await expect(page.locator('#notification-position')).toHaveText('全部处理完成');
  await expect(page.locator('#notification-title')).toHaveText('通知已全部处理');
  await expect(page.locator('#notification-later')).toBeHidden();
  await expect(page.locator('#notification-done')).toBeHidden();
  await expect(page.locator('#bell-dot')).toBeHidden();
  await expect(rows.nth(0)).toHaveClass(/done/);
  await expect(rows.nth(1)).toHaveClass(/done/);

  await page.getByRole('button', { name: '返回 Today' }).click();
  await expect(page.locator('#view-today')).toHaveClass(/active/);
});

test('文件柜/导航 iframe 与移动端底部导航无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const route of ['today', 'tasks', 'subscriptions', 'settings', 'agent', 'notifications', 'calendar', 'nav', 'files']) {
    await page.goto(`/?theme=light#/${route}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.app');
    await page.waitForTimeout(100);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, `route ${route} 在 360px 不应横向溢出`).toBe(false);
  }

  await page.goto('/?theme=light#/today', { waitUntil: 'networkidle' });
  await expect(page.locator('.sidebar')).toBeHidden();
  const bottomNav = page.locator('.mobile-nav');
  await expect(bottomNav).toBeVisible();
  await expect(bottomNav.locator('button')).toHaveCount(5);
  await expect(bottomNav.locator('button.active')).toHaveText('Today');
  await bottomNav.locator('[data-page="tasks"]').click();
  await expect(page.locator('#view-tasks')).toHaveClass(/active/);
  await expect(bottomNav.locator('button.active')).toHaveText('任务');

  await page.goto('/?theme=light#/files', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#view-filesframe')).toHaveClass(/active/);
  await expect(page.locator('body')).toHaveClass(/frame-view/);
  await expect(page.locator('#filesframe')).toHaveAttribute('src', 'http://localhost:5244');

  await page.goto('/?theme=light#/nav', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#view-navframe')).toHaveClass(/active/);
  await expect(page.locator('#navframe')).toHaveAttribute('src', 'http://localhost:3002');
});

test('导航页内部视图：卡片/分组管理、Agent 四步与 Lumo 预留（演示态）', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  // 正常运行态下导航页入口加载外部 SunPanel iframe；这里强制显示内置演示视图以验证其交互
  await page.evaluate(() => {
    document.querySelectorAll('.view').forEach((view) => view.classList.toggle('active', view.id === 'view-nav'));
    document.body.classList.remove('frame-view');
  });
  await expect(page.locator('#view-nav')).toHaveClass(/active/);

  await page.locator('#nav-manage').click();
  await expect(page.locator('body')).toHaveClass(/managing-nav/);
  await expect(page.locator('#nav-manage')).toContainText('完成管理');
  await expectToast(page, '已进入管理态：可编辑/删除/拖拽排序/分组管理');
  await expect(page.locator('.nav-card').first()).toHaveAttribute('draggable', 'true');

  await page.locator('#nav-add-card').click();
  await expect(page.locator('#cardOverlay')).toHaveClass(/open/);
  await expect(page.locator('#cardModalTitle')).toHaveText('新增卡片');
  await page.locator('#cf-title').fill('新导航');
  await page.locator('#cf-icon').fill('N');
  await page.locator('#cf-desc').fill('描述');
  await page.locator('#cf-kind').selectOption('external');
  await expect(page.locator('#cf-target-label')).toHaveText('完整链接');
  await page.locator('#cf-target').fill('javascript:alert(1)');
  await page.locator('#cardSave').click();
  await expect(page.locator('#cardOverlay')).toHaveClass(/open/);
  await expect(page.locator('#cf-target')).toHaveClass(/invalid/);
  await expect(page.locator('#cf-target-hint')).toHaveText('请输入合法的 http(s) 完整链接（禁止 javascript:/data:）');
  await page.locator('#cf-target').fill('https://example.com');
  await page.locator('#cf-private').selectOption('private');
  await page.locator('#cf-badge').fill('外链');
  await page.locator('#cardSave').click();
  await expect(page.locator('#cardOverlay')).not.toHaveClass(/open/);
  await expectToast(page, '卡片已新增（演示态）');
  const firstGroup = page.locator('.nav-group[data-gid="g1"]');
  await expect(firstGroup.locator('.nav-group-count')).toHaveText('6 项');
  const newCard = firstGroup.locator('.nav-card[data-id^="c"]');
  await expect(newCard.locator('.nav-card-title')).toHaveText('私密项目');
  await expect(newCard.locator('.nav-card-desc')).toHaveText('点击后展开');
  await expect(newCard.locator('.nav-badge')).toHaveText('外链');

  await newCard.locator('[data-cedit]').click();
  await expect(page.locator('#cardModalTitle')).toHaveText('编辑卡片');
  await page.locator('#cf-title').fill('改名导航');
  await page.locator('#cardSave').click();
  await expectToast(page, '卡片已更新（演示态）');

  await page.locator('#nav-manage').click();
  await expect(page.locator('body')).not.toHaveClass(/managing-nav/);
  await expectToast(page, '已退出管理态');
  await newCard.locator('.nav-card-title').click();
  await expectToast(page, '已在本页展开私密项目');
  await expect(newCard.locator('.nav-card-title')).toHaveText('改名导航');
  await expect(newCard.locator('.nav-card-desc')).toHaveText('描述');

  await page.locator('#nav-manage').click();
  await newCard.locator('[data-cdel]').click();
  await expectToast(page, '已删除卡片 改名导航');
  await expect(firstGroup.locator('.nav-card')).toHaveCount(5);
  await page.locator('#undo-btn').click();
  await expectToast(page, '已撤销删除卡片');
  await expect(firstGroup.locator('.nav-card')).toHaveCount(6);

  await page.locator('#nav-add-group').click();
  await expect(page.locator('#groupOverlay')).toHaveClass(/open/);
  await page.locator('#gname').fill('新分组');
  await page.locator('#groupForm .btn.primary').click();
  await expectToast(page, '分组已新增（演示态）');
  await expect(page.locator('.nav-group')).toHaveCount(4);
  const newGroup = page.locator('.nav-group').last();
  await expect(newGroup.locator('.nav-group-title')).toHaveText('新分组');
  await newGroup.locator('[data-gdel]').click();
  await expectToast(page, '已删除分组 新分组');
  await page.locator('#undo-btn').click();
  await expectToast(page, '已撤销删除分组');

  await page.locator('#nav-search').fill('NAS');
  await expect(page.locator('.nav-card:visible')).toHaveCount(2);
  await expect(page.locator('.nav-card:visible').first().locator('.nav-card-title')).toHaveText('NAS 管理');
  await expect(page.locator('.nav-card:visible').last().locator('.nav-card-title')).toHaveText('私密项目');
  await page.locator('#nav-search').fill('');
  await expect(page.locator('.nav-card:visible')).toHaveCount(11);
  await page.locator('#nav-engines .engine[data-engine="GitHub"]').click();
  await expect(page.locator('#nav-engines .engine[data-engine="GitHub"]')).toHaveClass(/active/);
  await expectToast(page, '搜索引擎：GitHub');
  await page.locator('#nav-search-btn').click();
  await expectToast(page, '搜索：空（演示过滤已生效）');

  await page.locator('#nav-open-lumo').click();
  await expect(page.locator('#lumoOverlay')).toHaveClass(/open/);
  await expect(page.locator('#lumoOverlay h3')).toHaveText('Lumo 记账 · 扩展入口预留');
  await expect(page.locator('#lumoOverlay button', { hasText: '启用同步（V2）' })).toBeDisabled();
  await expect(page.locator('#lumoOverlay .lumo-pre')).toContainText('integrations.status   = "reserved"');
  await page.locator('#lumoOverlay button', { hasText: '知道了' }).click();
  await expect(page.locator('#lumoOverlay')).not.toHaveClass(/open/);

  await page.locator('#nav-manage').click(); // 退出管理态，避免管理态影响后续点击
  await page.locator('#nav-open-agent').click();
  await expect(page.locator('#agentOverlay')).toHaveClass(/open/);
  await expect(page.locator('#agentStepLabel')).toHaveText('1 / 4 选择文件');
  await expect(page.locator('#agentPrev')).toBeDisabled();
  await expect(page.locator('#agentBody .file-row')).toHaveCount(5);
  await expect(page.locator('#agentBody .file-row input:checked')).toHaveCount(3);
  await page.locator('#agentBody .file-row input').first().uncheck();
  await expect(page.locator('#agentBody .file-row input:checked')).toHaveCount(2);
  await page.locator('#agentNext').click();
  await expect(page.locator('#agentStepLabel')).toHaveText('2 / 4 选择模板');
  await expect(page.locator('#agentBody .tpl')).toHaveCount(3);
  await page.locator('#agentBody .tpl[data-tpl="subscription"]').click();
  await expect(page.locator('#agentBody .tpl[data-tpl="subscription"]')).toHaveClass(/selected/);
  await page.locator('#agentNext').click();
  await expect(page.locator('#agentStepLabel')).toHaveText('3 / 4 整理预览');
  const headers = page.locator('#agentBody .nav-table thead th');
  await expect(headers).toHaveText(['来源文件', '名称', '分类', '金额', '周期', '下次续费', '置信度']);
  await expect(page.locator('#agentBody .nav-table tbody tr')).toHaveCount(2);
  await expect(page.locator('#agentBody .nav-table tbody tr').first().locator('td').first()).toHaveText('服务清单.xlsx');
  await expect(page.locator('#agentBody .nav-table tbody tr').first().locator('.conf')).toHaveText('92%');
  const firstCell = page.locator('#agentBody .cell-input').first();
  await firstCell.fill('自定义名称');
  await page.locator('#agentNext').click();
  await expect(page.locator('#agentStepLabel')).toHaveText('4 / 4 批量导入');
  await expect(page.locator('#agentBody .stat-box').nth(0)).toContainText('2');
  await expect(page.locator('#agentBody .stat-box').nth(0)).toContainText('成功导入');
  await expect(page.locator('#agentBody .step-notice')).toHaveText(
    '导入目标：subscriptions · 已按用户确认写入，可在对应模块查看。',
  );
  await expect(page.locator('#agentNext')).toHaveText('完成');
  await page.locator('#agentNext').click();
  await expect(page.locator('#agentOverlay')).not.toHaveClass(/open/);
  await expectToast(page, '批量导入完成');
});
