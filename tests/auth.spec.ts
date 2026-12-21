import { test, expect } from '@playwright/test';
import { E2E_PASSWORD } from './helpers';

test('登录门禁：未认证显示设置或登录页，提交后进入应用', async ({ page }) => {
  const meResponse = await page.request.get('/api/auth/me');
  expect(meResponse.ok()).toBeTruthy();
  const me = (await meResponse.json()) as {
    authenticated: boolean;
    setupRequired: boolean;
  };
  expect(me.authenticated).toBe(false);

  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('#auth-form')).toBeVisible();
  await expect(page.locator('.auth-title')).toHaveText(
    me.setupRequired ? '首次使用，设置访问密码' : '登录 Daydeck',
  );

  if (me.setupRequired) {
    await page.locator('#auth-display-name').fill('Owner');
  }
  await page.locator('#auth-password').fill(E2E_PASSWORD);
  await page.locator('#auth-submit').click();

  await expect(page.locator('.app')).toBeVisible();
  await expect(page.locator('#view-today')).toHaveClass(/active/);
});
