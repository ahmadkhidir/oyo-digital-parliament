/**
 * Accessibility sweep — the Phase 2 screens under WCAG 2.2 AA (`NFR-044`; `apps/web/AGENTS.md`
 * Checks).
 *
 * Axe runs over every Phase 2 screen in both launch locales. `expect.soft` lets the sweep finish, so
 * one violation names every offending rule and selector instead of the first. Automated checks cannot
 * judge reading order, focus order or a screen reader's experience; the manual keyboard and screen
 * reader pass is recorded in the gate report, not here.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';

import {
  createResponseStaffAccount,
  giveMemberOwnWard,
  memberIdForTelephone,
  seedDecline,
  setMemberLocale,
} from './support/database';
import { runAddress, uniqueTelephone, STAFF_PASSWORDS } from './support/environment';
import { registerResident, resident } from './support/member';
import { signInStaffAccount } from './support/staff';
import { publishedReference } from './support/submission';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Scan one page and report every serious or critical violation without stopping the sweep. */
async function scan(page: Page, context: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const blocking = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  const summary = blocking.map((violation) => ({
    rule: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.flatMap((node) => node.target),
  }));
  console.log(`A11Y ${context}: ${summary.length} blocking violation(s)`);
  if (summary.length > 0) console.log(JSON.stringify(summary, null, 2));
  expect.soft(blocking, `${context}: ${JSON.stringify(summary, null, 2)}`).toHaveLength(0);
}

/** A context with one source address and one locale cookie. */
async function contextFor(browser: Browser, locale: 'en-NG' | 'yo-NG') {
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': runAddress() },
    locale,
    timezoneId: 'Africa/Lagos',
  });
  await context.addCookies([
    { name: 'odp_locale', value: locale, domain: 'localhost', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
  ]);
  return context;
}

/** The accessible name of the focused element, as a screen reader would announce it. */
async function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (element === null) return '';
    const labelled = element.getAttribute('aria-label');
    if (labelled !== null && labelled !== '') return labelled;
    const labelText = (element as HTMLInputElement).labels?.[0]?.textContent;
    if (labelText !== undefined && labelText.trim() !== '') return labelText.trim();
    return (element.textContent ?? '').trim() || element.getAttribute('id') || element.tagName;
  });
}

/** Press Tab until the focused element's name matches, or the walk runs out. */
async function tabUntil(page: Page, pattern: RegExp, limit = 40): Promise<boolean> {
  for (let step = 0; step < limit; step += 1) {
    await page.keyboard.press('Tab');
    if (pattern.test(await focusedName(page))) return true;
  }
  return false;
}

test.describe('Phase 2 accessibility', () => {
  test('NFR-044: the keyboard path reaches the skip link, the form controls and the member actions', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const context = await contextFor(browser, 'en-NG');
    const page = await context.newPage();
    try {
      const person = resident();
      await registerResident(page, person);
      await expect(page).toHaveURL(/\/join\/ward$/);
      giveMemberOwnWard(memberIdForTelephone(person.telephone), uniqueTelephone().slice(-6));

      await page.goto('/submit?fresh=1');
      await page.getByLabel('An issue', { exact: true }).check();
      await page
        .getByLabel('What is happening, or what should happen', { exact: true })
        .fill('E2E keyboard path: the street light outside the primary school has been out for a month.');
      await page.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
      await page.getByLabel('Where is it?', { exact: true }).fill('Agbowo market, Ibadan North');
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      const reference = await publishedReference(page);

      // The skip link is the first stop, and activating it moves to the content anchor.
      await page.goto('/');
      await page.keyboard.press('Tab');
      expect(await focusedName(page)).toBe('Skip to the main content');
      await page.keyboard.press('Enter');
      expect(await page.evaluate(() => location.hash)).toBe('#content');

      // The submission form is reachable in order, control by control.
      await page.goto('/submit');
      expect(await tabUntil(page, /An issue/)).toBe(true);
      expect(await tabUntil(page, /What is happening/)).toBe(true);
      expect(await tabUntil(page, /Pillar/)).toBe(true);
      expect(await tabUntil(page, /Publish/)).toBe(true);

      // A member can reach the backing action and the correction action with the keyboard alone.
      await page.goto(`/s/${reference}`);
      expect(await tabUntil(page, /^Withdraw it$/)).toBe(true);
      await page.goto('/me');
      expect(await tabUntil(page, /^Correct my details$/)).toBe(true);
    } finally {
      await context.close();
    }
  });

  test('screens/01, 06, 07, 08, 09, 13, 15, 16 in en-NG and yo-NG', async ({ browser }) => {
    test.setTimeout(600_000);

    // Data for the sweep: one author, one decided submission, one awaiting submission.
    const setupContext = await contextFor(browser, 'en-NG');
    const setup = await setupContext.newPage();
    const author = resident();
    let awaiting = '';
    let decided = '';
    try {
      await registerResident(setup, author);
      await expect(setup).toHaveURL(/\/join\/ward$/);
      const memberId = memberIdForTelephone(author.telephone);
      const ward = giveMemberOwnWard(memberId, uniqueTelephone().slice(-6));

      const publish = async (label: string): Promise<string> => {
        await setup.goto('/submit?fresh=1');
        await setup.getByLabel('An issue', { exact: true }).check();
        await setup
          .getByLabel('What is happening, or what should happen', { exact: true })
          .fill(`E2E a11y ${label} ${uniqueTelephone().slice(-6)}: the market road has no drainage and floods the stalls.`);
        await setup.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
        await setup.getByLabel('Where is it?', { exact: true }).fill('Agbowo market, Ibadan North');
        await setup.getByRole('button', { name: 'Publish', exact: true }).click();
        await expect(setup.getByText('Your submission is on the record', { exact: true })).toBeVisible();
        const reference = await publishedReference(setup);
        return reference;
      };

      awaiting = await publish('awaiting');
      decided = await publish('decided');
      seedDecline(decided);

      // Staff session for the queue and composer, in its own context.
      const staffContext = await contextFor(browser, 'en-NG');
      const staff = await staffContext.newPage();
      const account = createResponseStaffAccount(uniqueTelephone().slice(-6), STAFF_PASSWORDS.response);
      await signInStaffAccount(staff, account);

      for (const locale of ['en-NG', 'yo-NG'] as const) {
        // Member locale is the account's own, so switch it before the signed-in scans.
        setMemberLocale(memberId, locale);
        const memberContext = await contextFor(browser, locale);
        const member = await memberContext.newPage();
        try {
          await member.goto('/');
          await scan(member, `/ member ${locale}`);
          await member.goto('/submit');
          await scan(member, `/submit ${locale}`);
          await member.goto(`/s/${awaiting}`);
          await scan(member, `/s/[reference] ${locale}`);
          await member.goto('/me');
          await scan(member, `/me ${locale}`);
          await member.goto('/commitments');
          await scan(member, `/commitments ${locale}`);
          await member.goto(`/declined?ward=${ward.wardId}`);
          await scan(member, `/declined ${locale}`);
        } finally {
          await memberContext.close();
        }

        const anonymousContext = await contextFor(browser, locale);
        const anonymous = await anonymousContext.newPage();
        try {
          await anonymous.goto('/');
          await scan(anonymous, `/ signed out ${locale}`);
          await anonymous.goto(`/s/${awaiting}`);
          await scan(anonymous, `/s/[reference] signed out ${locale}`);
        } finally {
          await anonymousContext.close();
        }

        // The staff screens read the locale cookie; a fresh staff context carries it.
        const staffLocaleContext = await contextFor(browser, locale);
        const staffLocalePage = await staffLocaleContext.newPage();
        try {
          const cookies = await staffContext.cookies();
          await staffLocaleContext.addCookies(cookies.filter((cookie) => cookie.name.startsWith('odp_staff')));
          await staffLocalePage.goto('/admin/queue');
          await scan(staffLocalePage, `/admin/queue ${locale}`);
          await staffLocalePage.goto(`/admin/queue/${awaiting}/decide`);
          await scan(staffLocalePage, `/admin/queue/[reference]/decide ${locale}`);
        } finally {
          await staffLocaleContext.close();
        }
      }

      await staffContext.close();
    } finally {
      await setupContext.close();
    }
  });
});
