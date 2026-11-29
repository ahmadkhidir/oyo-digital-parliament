/**
 * Flow 4 — reading the ward record (`FEAT-009` surface, `FEAT-007`, `FEAT-008`; `screens/01`,
 * `screens/07`, `screens/08`, `screens/09`, `screens/13`).
 *
 * The Phase 2 gate names four states the screens must show and the browser otherwise cannot reach:
 * **overdue** (the clock has passed twenty-one days), **withheld** (held for legal review),
 * **out-of-area** (excluded from the ledger) and **partially suppressed** (a count below five is not
 * published). Overdue and suppression are produced by the fixture because no control can make three
 * weeks pass or make a ward small enough; the rendering, the totals and the exclusion rules are the
 * product's own and are read through the screens.
 *
 * The empty and unresolved states are reached without a fixture, so they are exercised directly.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { expectAccessible } from './support/a11y';
import {
  backdateSubmission,
  giveMemberOwnWard,
  memberIdForTelephone,
  seedDecline,
  wardOfSubmission,
} from './support/database';
import { runAddress, uniqueTelephone } from './support/environment';
import { registerResident, resident } from './support/member';
import { publishedReference } from './support/submission';

/** A page with its own source address and locale. */
async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': runAddress() },
    locale: 'en-NG',
    timezoneId: 'Africa/Lagos',
  });
  return context.newPage();
}

/** Register a resident, place them in a fresh ward, and return the ward identifier. */
async function residentInOwnWard(page: Page): Promise<string> {
  const person = resident();
  await registerResident(page, person);
  await expect(page).toHaveURL(/\/join\/ward$/);
  const memberId = memberIdForTelephone(person.telephone);
  const ward = giveMemberOwnWard(memberId, uniqueTelephone().slice(-6));
  return ward.wardId;
}

/** Publish an issue and return its reference. */
async function publishIssue(page: Page, label: string): Promise<string> {
  const body = `E2E record ${label} ${uniqueTelephone().slice(-6)}: the market road has no drainage and floods the stalls.`;
  await page.goto('/submit');
  await page.getByLabel('An issue', { exact: true }).check();
  await page.getByLabel('What is happening, or what should happen', { exact: true }).fill(body);
  await page.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
  await page.getByLabel('Where is it?', { exact: true }).fill('Agbowo market, Ibadan North');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Your submission is on the record', { exact: true })).toBeVisible();
  const reference = await publishedReference(page);
  expect(reference).toMatch(/^ODP-\d{6}$/);
  return reference;
}

test.describe('record reading', () => {
  test('screens/01: an unresolved ward replaces the summary, and a quiet ward shows its empty state', async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const page = await freshPage(browser);
    try {
      // Unresolved ward: the summary is replaced by the way to complete the ward.
      const person = resident();
      await registerResident(page, person);
      await expect(page).toHaveURL(/\/join\/ward$/);
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Your ward is not confirmed yet' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Confirm your ward', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'What your ward has asked for' })).toHaveCount(0);

      // A ward with nothing in it states the empty state rather than four zeroes as a record.
      const memberId = memberIdForTelephone(person.telephone);
      const ward = giveMemberOwnWard(memberId, uniqueTelephone().slice(-6));
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'What your ward has asked for' })).toBeVisible();
      await expect(
        page.getByText(
          'No submission has been decided, left past the answer date or withheld yet.',
          { exact: false },
        ),
      ).toBeVisible();
      await expect(page.getByText('Not published', { exact: true })).toHaveCount(0);
      await expectAccessible(page, '/ record home empty (en-NG)');

      // The two registers state the same emptiness in their own words.
      await page.goto(`/commitments?ward=${ward.wardId}`);
      await expect(
        page.getByText(/^Nothing (matches those filters|has been committed yet)$/),
      ).toBeVisible();
      await page.goto(`/declined?ward=${ward.wardId}`);
      await expect(page.getByText('Nothing to record for this period', { exact: true })).toBeVisible();
    } finally {
      await page.context().close();
    }
  });

  test('screens/01, screens/07, screens/09: overdue, declined and partially suppressed states render and reconcile', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const page = await freshPage(browser);
    try {
      const ward = await residentInOwnWard(page);
      const overdueReference = await publishIssue(page, 'overdue');
      const declinedReference = await publishIssue(page, 'declined');
      expect(wardOfSubmission(overdueReference)).toBe(ward);

      // No control makes three weeks pass, so the fixture moves the publication instant back.
      backdateSubmission(overdueReference, 30);
      seedDecline(declinedReference);

      // `screens/01` Suppressed: one and one are below five, so both figures are replaced rather than
      // published; zero is still published as zero, which makes this the partial state.
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'What your ward has asked for' })).toBeVisible();
      await expect(page.getByText('Not published', { exact: true })).toHaveCount(2);
      await expect(
        page.getByText('A figure below five is not published, because it could identify the author.'),
      ).toBeVisible();
      await expect(page.getByText('0', { exact: true }).first()).toBeVisible();

      // `screens/07` Overdue: the derived label, the explanation and the way to the ledger.
      await page.goto(`/s/${overdueReference}`);
      await expect(page.getByText('Overdue', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Past the answer date', { exact: true })).toBeVisible();
      await expect(
        page.getByText('The twenty-one days have passed and no decision is published.', { exact: false }),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: 'See the public ledger', exact: true })).toBeVisible();
      await expectAccessible(page, '/s/[reference] overdue (en-NG)');

      // `FEAT-007` / `screens/07` Declined: the decision and its full reason.
      await page.goto(`/s/${declinedReference}`);
      await expect(page.getByText('The campaign declined this', { exact: true })).toBeVisible();
      await expect(
        page.getByText('The campaign is not funding this in the current quarter.'),
      ).toBeVisible();

      // `screens/09` / `FEAT-008`: the ledger carries both, with its totals and the reconciliation note.
      await page.goto(`/declined?ward=${ward}`);
      await expect(page.getByRole('heading', { name: "The ledger’s totals" })).toBeVisible();
      await expect(page.getByText('Past the answer date', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Declined', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Unanswered', { exact: true }).first()).toBeVisible();
      await expect(page.getByText(overdueReference, { exact: false }).first()).toBeVisible();
      await expect(page.getByText(/^[0-9]+ days past the answer date$/)).toBeVisible();
      await expect(page.getByText(declinedReference, { exact: false }).first()).toBeVisible();
      await expect(
        page.getByText('These figures reconcile with the published answer rate. Out-of-area submissions are excluded.'),
      ).toBeVisible();
      await expectAccessible(page, '/declined populated (en-NG)');
    } finally {
      await page.context().close();
    }
  });

  test('screens/13: My Record lists the member’s submission with its decision and the proposals they backed', async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const authorPage = await freshPage(browser);
    const backerPage = await freshPage(browser);
    try {
      await residentInOwnWard(authorPage);
      const reference = await publishIssue(authorPage, 'mine');
      seedDecline(reference);

      await authorPage.goto('/me');
      await expect(authorPage.getByRole('heading', { name: 'My Record', level: 1 })).toBeVisible();
      await expect(authorPage.getByRole('heading', { name: 'Your submissions' })).toBeVisible();
      await expect(authorPage.getByText(reference, { exact: false }).first()).toBeVisible();
      await expect(authorPage.getByText('Decline', { exact: true }).first()).toBeVisible();
      await expect(authorPage.getByText('Answered', { exact: false }).first()).toBeVisible();
      await expectAccessible(authorPage, '/me populated (en-NG)');

      // A second member backs the proposal, and My Record lists what they backed rather than writing
      // a second submission (`FEAT-005`).
      await residentInOwnWard(backerPage);
      await backerPage.goto(`/s/${reference}`);
      await backerPage.getByRole('button', { name: 'Back this', exact: true }).click();
      await expect(
        backerPage.getByText('Your backing is recorded. The count has gone up by one.', { exact: true }),
      ).toBeVisible();

      await backerPage.goto('/me');
      await expect(backerPage.getByRole('heading', { name: 'Proposals you backed' })).toBeVisible();
      await expect(backerPage.getByText(reference, { exact: false }).first()).toBeVisible();
      await expect(backerPage.getByText('Active', { exact: true }).first()).toBeVisible();
    } finally {
      await authorPage.context().close();
      await backerPage.context().close();
    }
  });
});
