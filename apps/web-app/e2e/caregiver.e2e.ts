/** A caregiver signs up, adds a patient and a medication, then uses history and settings (FR-MED, FR-HIS, FR-SET). */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { HISTORY_CSV_HEADER } from '@yajai/contract';
import { addPatient, expectAccessible, m, register, tab } from './helpers';

test('caregiver manages meds, reads history and changes settings', async ({ page }) => {
  await register(page, 'น้องเอ');
  await expectAccessible(page);
  await addPatient(page, 'คุณยายทดสอบ');
  await expectAccessible(page);

  await tab(page, m.nav.meds).click();
  await expect(page.getByText(m.meds.empty)).toBeVisible();
  await page.getByRole('button', { name: m.meds.add }).click();
  await page.getByLabel(m.medEdit.name).fill('ยาลดความดัน');
  await page.getByRole('button', { name: m.labels.round.noon }).click();
  await expectAccessible(page);
  await page.getByRole('button', { name: m.common.save }).click();
  await expect(page.getByText(m.medEdit.added('ยาลดความดัน'))).toBeVisible();
  const card = page.getByRole('button', { name: /ยาลดความดัน/ });
  await expect(card).toContainText(m.meds.perDose(1, m.labels.food.after));
  await expectAccessible(page);

  // edit: archive-on-edit gives the medication a new id, and the screen still returns to the list
  await card.click();
  await page.getByRole('button', { name: m.medEdit.more }).click();
  await page.getByRole('button', { name: m.common.save }).click();
  await expect(page.getByText(m.medEdit.saved)).toBeVisible();
  await expect(page.getByRole('button', { name: /ยาลดความดัน/ })).toContainText(m.meds.perDose(2, m.labels.food.after));

  await tab(page, m.nav.history).click();
  await expect(page.getByRole('heading', { name: m.history.title(7) })).toBeVisible();
  await page.getByRole('tab', { name: m.history.range(30) }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: m.history.csv }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^yajai-.+\.csv$/);
  const text = await readFile(await file.path(), 'utf8');
  expect(text.startsWith(`\uFEFF${HISTORY_CSV_HEADER.join(',')}`)).toBe(true);
  await expectAccessible(page);

  await tab(page, m.nav.settings).click();
  await page.getByRole('button', { name: m.settings.minutes(45) }).click();
  await expect(page.getByText(m.common.saved)).toBeVisible();
  await expect(page.getByRole('button', { name: m.settings.minutes(45) })).toHaveAttribute('aria-pressed', 'true');
  await expectAccessible(page);
});
