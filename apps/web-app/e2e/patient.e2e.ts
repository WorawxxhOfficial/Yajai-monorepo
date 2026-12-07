/** Phase 5 flows: onboarding, patient mode, password reset by a teammate, editing and deleting a patient. */
import { expect, test } from '@playwright/test';
import { addPatient, expectAccessible, inviteLink, m, register, tab, uniqueEmail } from './helpers';

test('onboarding: someone who takes their own medicine, skipping pairing and LINE (FR-ONB)', async ({ page }) => {
  await register(page, 'วัฒนี');
  await expect(page.getByRole('heading', { name: m.addPatient.who })).toBeVisible();
  await page.getByRole('button', { name: m.addPatient.self }).click();
  await page.getByLabel(m.addPatient.name).fill('วัฒนี');
  await page.getByLabel(m.addPatient.age).fill('67');
  await page.getByLabel(m.addPatient.healthNote).fill('แพ้เพนิซิลลิน');
  await expect(page.getByRole('button', { name: m.addPatient.submit })).toBeDisabled();
  await page.getByRole('checkbox').check();
  await expectAccessible(page);
  await page.getByRole('button', { name: m.addPatient.submit }).click();

  await expect(page.getByRole('heading', { name: m.addPatient.pairTitle })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: m.addPatient.skip }).click();
  await expect(page.getByRole('heading', { name: m.addPatient.lineTitle })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: m.addPatient.finish }).click();
  await expect(page.getByRole('heading', { name: 'วัฒนี', exact: true })).toBeVisible();

  // the details are kept, and the health note is shown to the caregiver (FR-ONB-2)
  await tab(page, m.nav.settings).click();
  await expect(page.getByLabel(m.addPatient.age)).toHaveValue('67');
  await expect(page.getByLabel(m.addPatient.healthNote)).toHaveValue('แพ้เพนิซิลลิน');
});

test('a patient-only account gets patient mode: big text, no menus (FR-P-1, FR-P-4)', async ({ page, browser }) => {
  await register(page, 'ลูกสาว');
  await addPatient(page, 'คุณยายพิม');
  const url = await inviteLink(page, 'patient');

  const other = await browser.newContext();
  const yai = await other.newPage();
  await register(yai, 'ยายพิม', url);
  await yai.getByRole('button', { name: m.invite.accept }).click();
  await expect(yai.getByText(m.invite.joined)).toBeVisible();
  await expect(yai.getByRole('heading', { name: m.patient.hello('ยายพิม') })).toBeVisible();
  await expect(yai.getByText(m.patient.noDevice)).toBeVisible();
  await expect(yai.getByRole('navigation')).toHaveCount(0);
  expect(await yai.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('18px');
  const take = yai.getByRole('button', { name: m.patient.takeNow });
  if (await take.count() > 0) expect((await take.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(56);
  await expectAccessible(yai);
  await other.close();
});

test('a teammate makes a reset link; the new password works and the old one does not (FR-AUTH-4)', async ({ page, browser }) => {
  await register(page, 'น้องเอ');
  await addPatient(page, 'คุณตาสม');
  const url = await inviteLink(page, 'caregiver');

  const other = await browser.newContext();
  const bee = await other.newPage();
  const beeEmail = uniqueEmail('bee');
  await bee.goto(url);
  await bee.getByRole('button', { name: m.auth.toRegister }).click();
  await bee.getByLabel(m.auth.displayName).fill('น้องบี');
  await bee.getByLabel(m.auth.email).fill(beeEmail);
  await bee.getByLabel(m.auth.password).fill('correct horse battery');
  await bee.getByRole('button', { name: m.auth.register, exact: true }).click();
  await bee.getByRole('button', { name: m.invite.accept }).click();
  await other.close();

  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: 'น้องบี' });
  await row.getByRole('button', { name: m.settings.resetLink }).click();
  const link = await row.getByLabel(m.settings.resetLink).inputValue();
  expect(link).toContain('/#/reset/');

  const fresh = await browser.newContext();
  const b2 = await fresh.newPage();
  await b2.goto(`/${new URL(link).hash}`);
  await expect(b2.getByRole('heading', { name: m.reset.title })).toBeVisible();
  await expectAccessible(b2);
  // the hint inside the label is part of its name, so match the first password field
  await b2.getByLabel(m.reset.password).first().fill('new horse battery');
  await b2.getByLabel(m.reset.again).fill('new horse battery');
  await b2.getByRole('button', { name: m.reset.submit }).click();
  await expect(b2.getByText(m.reset.done)).toBeVisible();

  await b2.getByLabel(m.auth.email).fill(beeEmail);
  await b2.getByLabel(m.auth.password).fill('correct horse battery');
  await b2.getByRole('button', { name: m.auth.login, exact: true }).click();
  await expect(b2.getByRole('alert')).toBeVisible();
  await b2.getByLabel(m.auth.password).fill('new horse battery');
  await b2.getByRole('button', { name: m.auth.login, exact: true }).click();
  await expect(b2.getByText('คุณตาสม').first()).toBeVisible();
  await fresh.close();
});

test('forgot password answers the same for any email (FR-AUTH-4)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: m.auth.forgot }).click();
  await page.getByLabel(m.auth.email).fill(uniqueEmail('nobody'));
  await page.getByRole('button', { name: m.auth.forgotSend }).click();
  await expect(page.getByText(m.auth.forgotSent)).toBeVisible();
  await expectAccessible(page);
});

test('edit the patient, then delete them with the name typed (FR-SET-5)', async ({ page }) => {
  await register(page, 'น้องซี');
  await addPatient(page, 'คุณป้าแดง');
  await tab(page, m.nav.settings).click();
  await page.getByLabel(m.addPatient.phone).fill('081-234-5678');
  await page.getByRole('button', { name: m.common.save, exact: true }).click();
  await expect(page.getByText(m.settings.profileSaved)).toBeVisible();

  await page.getByRole('button', { name: m.settings.deleteStart }).click();
  const confirm = page.getByRole('button', { name: m.settings.deleteConfirm });
  await page.getByLabel(m.settings.deleteType('คุณป้าแดง')).fill('คุณป้า');
  await expect(confirm).toBeDisabled();
  await expectAccessible(page);
  await page.getByLabel(m.settings.deleteType('คุณป้าแดง')).fill('คุณป้าแดง');
  await confirm.click();
  await expect(page.getByText(m.settings.deleted('คุณป้าแดง'))).toBeVisible();
  // no patients left: onboarding again
  await expect(page.getByRole('heading', { name: m.addPatient.who })).toBeVisible();
});
