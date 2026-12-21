import { expect, type Page } from '@playwright/test';

export const E2E_PASSWORD = 'daydeck-e2e-password';

export async function ensureAuthenticated(page: Page): Promise<void> {
  const meRes = await page.request.get('/api/auth/me');
  expect(meRes.ok()).toBeTruthy();
  const me = (await meRes.json()) as {
    authenticated: boolean;
    setupRequired: boolean;
    csrfToken: string;
  };
  if (me.authenticated) return;

  const headers = { 'x-csrf-token': me.csrfToken };
  const res = me.setupRequired
    ? await page.request.post('/api/auth/setup', {
        headers,
        data: { password: E2E_PASSWORD, displayName: 'Owner' },
      })
    : await page.request.post('/api/auth/login', {
        headers,
        data: { password: E2E_PASSWORD },
      });
  expect(res.ok()).toBeTruthy();
}
