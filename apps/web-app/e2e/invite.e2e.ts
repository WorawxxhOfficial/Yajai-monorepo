/** Invite link: a second caregiver joins through it, then is removed (FR-SET-1). */
import { expect, test } from '@playwright/test';
import { addPatient, expectAccessible, m, register, tab } from './helpers';

test('a caregiver invites another, who joins and can be removed', async ({ page, browser }) => {
  await register(page, 'น้องเอ');
  await addPatient(page, 'คุณตาทดสอบ');
  await tab(page, m.nav.settings).click();
  await page.getByRole('button', { name: m.settings.invite }).click();
  await page.getByLabel(m.settings.relation).fill('ลูกชาย');
  await page.getByRole('button', { name: m.settings.createInvite }).click();
  const url = await page.getByLabel(m.settings.inviteTitle).inputValue();
  expect(url).toContain('/#/invite/');
  await expectAccessible(page);

  const other = await browser.newContext();
  const bee = await other.newPage();
  await register(bee, 'น้องบี', new URL(url).hash ? `/${new URL(url).hash}` : url);
  await expect(bee.getByRole('heading', { name: m.invite.title })).toBeVisible();
  await expectAccessible(bee);
  await bee.getByRole('button', { name: m.invite.accept }).click();
  await expect(bee.getByText('คุณตาทดสอบ').first()).toBeVisible();
  await other.close();

  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: 'น้องบี' });
  await expect(row).toContainText('ลูกชาย');
  page.once('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: m.settings.remove }).click();
  await expect(page.getByText(m.settings.removed('น้องบี'))).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'น้องบี' })).toHaveCount(0);
});
