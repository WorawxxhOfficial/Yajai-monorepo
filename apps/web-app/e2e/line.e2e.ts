/** A caregiver links the family LINE group from Settings, as LINE would deliver the code (FR-LINE-1, FR-LINE-3, FR-LINE-7). */
import { createHmac } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { API_PORT, E2E_LINE_SECRET } from '../playwright.config';
import { addPatient, expectAccessible, m, register, tab } from './helpers';

/** Post one text message to the webhook, signed like LINE signs it. */
async function lineSays(request: APIRequestContext, source: object, text: string) {
  const body = JSON.stringify({ events: [{ type: 'message', timestamp: Date.now(), replyToken: 'r1', source, message: { type: 'text', id: '1', text } }] });
  const res = await request.post(`http://localhost:${API_PORT}/line/webhook`, {
    headers: { 'content-type': 'application/json', 'x-line-signature': createHmac('sha256', E2E_LINE_SECRET).update(body).digest('base64') },
    data: body,
  });
  expect(res.status()).toBe(200);
}

test('caregiver links their own LINE and the family group, then unlinks the group', async ({ page, request }) => {
  await register(page, 'น้องเอ');
  await addPatient(page, 'คุณยายไลน์');
  await tab(page, m.nav.settings).click();
  await expect(page.getByRole('heading', { name: m.line.title })).toBeVisible();

  const rows = page.locator('.linkrow');
  await rows.filter({ hasText: m.line.me }).getByRole('button', { name: m.line.getCode }).click();
  const myCode = (await rows.filter({ hasText: m.line.me }).getByTestId('link-code').textContent()) ?? '';
  expect(myCode).toMatch(/^\d{6}$/);
  await expect(page.getByRole('link', { name: /@yajai-e2e/ })).toBeVisible();
  await expectAccessible(page);
  const stamp = `${Date.now()}${test.info().project.name}`;
  await lineSays(request, { type: 'user', userId: `U${stamp}` }, myCode);
  // the screen notices the link by itself while the code is shown
  await expect(rows.filter({ hasText: m.line.me })).toContainText(m.line.linked);
  await expect(rows.filter({ hasText: m.line.me }).getByTestId('link-code')).toHaveCount(0);

  await rows.filter({ hasText: m.line.group }).getByRole('button', { name: m.line.getCode }).click();
  const groupCode = (await rows.filter({ hasText: m.line.group }).getByTestId('link-code').textContent()) ?? '';
  expect(groupCode).toMatch(/^ผูก \d{6}$/);
  await lineSays(request, { type: 'group', groupId: `C${stamp}`, userId: `U${stamp}` }, groupCode);

  await page.reload();
  await expect(rows.filter({ hasText: m.line.me })).toContainText(m.line.linked);
  await expect(rows.filter({ hasText: m.line.group })).toContainText(m.line.linked);
  await expectAccessible(page);

  page.once('dialog', (d) => { void d.accept(); });
  await page.getByRole('button', { name: m.line.unlinkGroup }).click();
  await expect(page.getByText(m.line.unlinked)).toBeVisible();
  await expect(rows.filter({ hasText: m.line.group })).toContainText(m.line.notLinked);
});

test('push needs a server key: without one the app says so instead of asking permission', async ({ page }) => {
  await register(page, 'คุณบี');
  await addPatient(page, 'คุณตาพุช');
  await tab(page, m.nav.settings).click();
  await expect(page.getByText(m.push.off)).toBeVisible();
  await expect(page.getByRole('button', { name: m.push.enable })).toHaveCount(0);
});
