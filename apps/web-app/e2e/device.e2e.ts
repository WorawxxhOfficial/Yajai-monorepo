/** A caregiver pairs a (simulated) device, fills its tray and uses the device settings (FR-PAIR, FR-REF, FR-MED-2, FR-SET-4). */
import { expect, test } from '@playwright/test';
import { ERROR_INFO } from '@yajai/contract';
import { startSimDevice, type SimDevice } from './device';
import { addPatient, expectAccessible, m, register, tab } from './helpers';

let device: SimDevice;
test.beforeEach(async () => { device = await startSimDevice(); });
test.afterEach(async () => { await device.stop(); });

test('caregiver pairs a device, refills it and unpairs it', async ({ page }) => {
  test.setTimeout(90_000);
  await register(page, 'น้องเอ');
  await addPatient(page, 'คุณยายเครื่อง');

  // one bedtime medication: at most 7 slots to fill
  await tab(page, m.nav.meds).click();
  await page.getByRole('button', { name: m.meds.add }).click();
  await page.getByLabel(m.medEdit.name).fill('ยานอนหลับ');
  await page.getByRole('button', { name: m.labels.round.morning }).click(); // on by default: turn it off
  await page.getByRole('button', { name: m.labels.round.bedtime }).click();
  await page.getByRole('button', { name: m.common.save }).click();
  await expect(page.getByText(m.medEdit.added('ยานอนหลับ'))).toBeVisible();
  await expect(page.getByText(m.meds.noCycle)).toBeVisible();

  // the sticker QR opens the pair screen with the id and code filled in
  await page.goto(`/#/pair?d=${device.deviceId}&c=${device.claimCode}`);
  await expect(page.getByLabel(m.pair.deviceId)).toHaveValue(device.deviceId);
  await expectAccessible(page);
  await page.getByRole('button', { name: m.pair.submit }).click();
  await expect(page.getByText(m.pair.done)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(device.deviceId)).toBeVisible();
  await expect(page.getByText(m.common.online)).toBeVisible();

  await tab(page, m.nav.meds).click();
  await page.getByRole('button', { name: m.meds.refill }).click();
  await page.getByRole('button', { name: m.refill.start }).click();
  await expect(page.getByText(m.refill.ready)).toBeVisible({ timeout: 10_000 });
  await expectAccessible(page);
  const progress = page.getByRole('progressbar');
  const total = Number(await progress.getAttribute('aria-valuemax'));
  expect(total).toBeGreaterThan(0);
  expect(total).toBeLessThanOrEqual(7);
  for (let i = 2; i <= total; i++) {
    await page.getByRole('button', { name: m.refill.next }).click();
    await expect(progress).toHaveAttribute('aria-valuenow', String(i));
    await expect(page.getByText(m.refill.ready)).toBeVisible({ timeout: 10_000 });
  }
  const finish = page.getByRole('button', { name: m.refill.finish });
  await expect(finish).toBeEnabled();
  await finish.click();
  await expect(page.getByText(m.refill.done(total))).toBeVisible();
  await expect(page.getByText(m.meds.noCycle)).toBeHidden();
  await expect(page.getByRole('img', { name: new RegExp(m.meds.legend.filled) }).first()).toBeVisible();
  await expectAccessible(page);

  await tab(page, m.nav.settings).click();
  await page.getByRole('button', { name: m.settings.testSound }).click();
  await expect(page.getByText(m.settings.testSent)).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: m.settings.unpair }).click();
  await expect(page.getByText(m.settings.unpaired)).toBeVisible();
  await expect(page.getByText(m.settings.noDevice)).toBeVisible();
  await expectAccessible(page);
});

test('a wrong claim code is refused', async ({ page }) => {
  await register(page, 'คุณบี');
  await addPatient(page, 'คุณตาเครื่อง');
  await page.goto(`/#/pair?d=${device.deviceId}&c=AAAAAA`);
  await page.getByRole('button', { name: m.pair.submit }).click();
  await expect(page.getByRole('alert')).toHaveText(ERROR_INFO.CLAIM_CODE_INVALID.message);
});
