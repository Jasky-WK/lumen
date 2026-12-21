import { test, expect } from '@playwright/test';
import { ensureAuthenticated } from './helpers';

test.beforeEach(async ({ page }) => {
  await ensureAuthenticated(page);
});

const PAGES = ['today', 'tasks', 'subscriptions', 'settings', 'agent'] as const;
const THEMES = ['light', 'dark'] as const;
const VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
] as const;

for (const theme of THEMES) {
  for (const viewport of VIEWPORTS) {
    for (const pageName of PAGES) {
      test(`${theme}-${pageName}-${viewport.width}x${viewport.height}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.goto(`/?theme=${theme}#/${pageName}`, { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForSelector('.app');
        await expect(page.locator(`#view-${pageName}`)).toHaveClass(/active/);
        expect(await page.evaluate(() => document.body.classList.contains('dark'))).toBe(theme === 'dark');
        // 固定主题与时间的静态演示数据，避免非必要动效干扰截图
        await expect(page).toHaveScreenshot(
          `${theme}-${pageName}-${viewport.width}x${viewport.height}.png`,
          { fullPage: false },
        );
      });
    }
  }
}
