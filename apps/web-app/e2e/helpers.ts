/** Shared steps for the e2e flows. Labels come from the app's messages module, never retyped. */
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { m } from '../src/messages';

export { m };

let counter = 0;
export const uniqueEmail = (who: string) => `${who}-${Date.now()}-${process.pid}-${counter++}@e2e.yajai.test`;

export async function register(page: Page, name: string, url = '/') {
  await page.goto(url);
  await page.getByRole('button', { name: m.auth.toRegister }).click();
  await page.getByLabel(m.auth.displayName).fill(name);
  await page.getByLabel(m.auth.email).fill(uniqueEmail(name.replace(/\W/g, '') || 'user'));
  await page.getByLabel(m.auth.password).fill('correct horse battery');
  await page.getByRole('button', { name: m.auth.register, exact: true }).click();
}

/** Onboarding step 1 for someone the user looks after, then skip pairing and LINE (FR-ONB-1…4). */
export async function addPatient(page: Page, name: string) {
  await page.getByRole('button', { name: m.addPatient.other }).click();
  await page.getByLabel(m.addPatient.name).fill(name);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: m.addPatient.submit }).click();
  await expect(page.getByText(m.addPatient.done(name))).toBeVisible();
  await page.getByRole('button', { name: m.addPatient.skip }).click();
  await page.getByRole('button', { name: m.addPatient.finish }).click();
  await expect(page.getByRole('heading', { name: name })).toBeVisible();
}

/** A caregiver's invite link for `role`, as a same-origin path. */
export async function inviteLink(page: Page, role: 'caregiver' | 'patient'): Promise<string> {
  await tab(page, m.nav.settings).click();
  await page.getByRole('button', { name: m.settings.invite }).click();
  await page.getByRole('button', { name: m.labels.role[role], exact: true }).click();
  await page.getByRole('button', { name: m.settings.createInvite }).click();
  return `/${new URL(await page.getByLabel(m.settings.inviteTitle).inputValue()).hash}`;
}

export const tab = (page: Page, label: string) => page.getByRole('navigation').getByRole('button', { name: label });

/** No serious or critical accessibility problems and no sideways scrolling on the current screen (NFR-3). */
export async function expectAccessible(page: Page) {
  // a fading-in toast would be measured at partial opacity
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const bad = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  // nothing wider than the screen (a 390 px phone must never scroll sideways)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}
