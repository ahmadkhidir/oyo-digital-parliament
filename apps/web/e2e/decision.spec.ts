/**
 * Flow 7 — publishing a decision (`FEAT-007`, `FEAT-008`; `screens/15`, `screens/16`,
 * `screens/07`, `screens/08`, `screens/09` against `C-040` to `C-044`, `EVT-026`, `EVT-028`,
 * `EVT-048`).
 *
 * The gate drives the three outcomes through the composer, reads them back on the public record, the
 * commitment register and the public ledger, and proves a revision keeps the earlier answer visible.
 * It covers the reservation (`Save draft` holds the case for its author and releases on request), the
 * refusal of a commitment dated in the past, and the field-by-field validation a publish returns.
 *
 * Each flow creates a response-staff credential of its own (`C-092`), so two decision flows can enrol
 * a second factor in one run without touching the seeded fixture.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import {
  createResponseStaffAccount,
  giveMemberOwnWard,
  memberIdForTelephone,
  staffAnalyticsRows,
} from './support/database';
import { runAddress, uniqueTelephone, STAFF_PASSWORDS } from './support/environment';
import { registerResident, resident } from './support/member';
import { publishedReference } from './support/submission';
import { signInStaffAccount } from './support/staff';

/** A page with its own source address and locale. */
async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': runAddress() },
    locale: 'en-NG',
    timezoneId: 'Africa/Lagos',
  });
  return context.newPage();
}

/** The calendar date `days` from today, in the `YYYY-MM-DD` form the control takes. */
function dateFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Register an author in a ward of their own and return the ward identifier. */
async function authorInOwnWard(page: Page): Promise<string> {
  const person = resident();
  await registerResident(page, person);
  await expect(page).toHaveURL(/\/join\/ward$/);
  const memberId = memberIdForTelephone(person.telephone);
  const ward = giveMemberOwnWard(memberId, uniqueTelephone().slice(-6));
  return ward.wardId;
}

/** Publish an issue through the form and return its public reference. */
async function publishIssue(page: Page, label: string): Promise<string> {
  const body = `E2E decision ${label} ${uniqueTelephone().slice(-6)}: the primary school has no safe water and the borehole is dry.`;
  await page.goto('/submit');
  await page.getByLabel('An issue', { exact: true }).check();
  await page.getByLabel('What is happening, or what should happen', { exact: true }).fill(body);
  await page.getByLabel('Pillar', { exact: true }).selectOption('education');
  await page.getByLabel('Where is it?', { exact: true }).fill('Ilora, Afijio');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Your submission is on the record', { exact: true })).toBeVisible();
  const reference = await publishedReference(page);
  expect(reference).toMatch(/^ODP-\d{6}$/);
  return reference;
}

/** Open the queue narrowed to one ward, then the composer for one submission. */
async function openComposer(page: Page, wardId: string, reference: string): Promise<void> {
  await page.goto(`/admin/queue?area=${encodeURIComponent(`ward:${wardId}`)}`);
  await expect(page.getByRole('heading', { name: 'Decision queue', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: reference, exact: true }).first().click();
  await expect(
    page.getByRole('heading', { name: `Record a decision on ${reference}`, level: 1 }),
  ).toBeVisible();
}

/** Fill the fields a commit needs and publish it through the confirmation step. */
async function publishCommit(
  page: Page,
  input: { readonly owner: string; readonly reason: string; readonly date: string },
): Promise<void> {
  await page.getByLabel('Commit', { exact: true }).check();
  await page.getByLabel('Owner', { exact: true }).fill(input.owner);
  await page.getByLabel('Cost band', { exact: true }).selectOption('5m_to_20m');
  await page.getByLabel('Target date', { exact: true }).fill(input.date);
  await page.getByLabel('Pillar', { exact: true }).selectOption('education');
  await page.getByLabel('Reason', { exact: true }).fill(input.reason);
  await page.getByRole('button', { name: 'Review the commitment', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Publish this commitment?' })).toBeVisible();
  await expect(page.getByText(input.owner, { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Publish the commitment', exact: true }).click();
}

test.describe('FEAT-007 / FEAT-008 decisions', () => {
  test('screens/16, screens/07, screens/08, screens/09: commit, decline, refer and a revision reach every register', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const authorPage = await freshPage(browser);
    const staffPage = await freshPage(browser);
    try {
      const ward = await authorInOwnWard(authorPage);
      const staff = createResponseStaffAccount(
        uniqueTelephone().slice(-6),
        STAFF_PASSWORDS.response,
      );
      await signInStaffAccount(staffPage, staff);

      const committed = await publishIssue(authorPage, 'commit');

      // `screens/15`: the queue shows the case, its answer rate and the working order.
      await staffPage.goto(`/admin/queue?area=${encodeURIComponent(`ward:${ward}`)}`);
      await expect(staffPage.getByRole('heading', { name: 'Decision queue', level: 1 })).toBeVisible();
      await expect(staffPage.getByText('Answered within twenty-one days').first()).toBeVisible();
      await expect(staffPage.getByText('Due today', { exact: true })).toBeVisible();
      await expect(staffPage.getByRole('link', { name: committed, exact: true }).first()).toBeVisible();

      await openComposer(staffPage, ward, committed);
      await publishCommit(staffPage, {
        owner: 'E2E Works Director',
        reason: 'The borehole is costed in this quarter and the works department will deliver it.',
        date: dateFromToday(180),
      });
      await expect(staffPage).toHaveURL(new RegExp(`/admin/queue\\?published=${committed}`));
      await expect(
        staffPage.getByText(`The decision on ${committed} is published.`, { exact: true }),
      ).toBeVisible();

      // `screens/07`: the decision block, the commitment and the signatory are public.
      await authorPage.goto(`/s/${committed}`);
      await expect(authorPage.getByText('The campaign committed to this', { exact: true })).toBeVisible();
      await expect(authorPage.getByText('Owner: E2E Works Director', { exact: true })).toBeVisible();
      await expect(authorPage.getByText('Cost band: \u20a65 million to \u20a620 million', { exact: true })).toBeVisible();
      await expect(authorPage.getByText('Signed by E2E Response Staff', { exact: false })).toBeVisible();
      await expect(authorPage.getByText('Committed', { exact: true }).first()).toBeVisible();

      // `screens/08`: the promise is in the register with its own figures.
      await authorPage.goto(`/commitments?ward=${ward}`);
      await expect(authorPage.getByRole('heading', { name: 'Every commitment the campaign has made' })).toBeVisible();
      await expect(authorPage.getByText(committed, { exact: false }).first()).toBeVisible();
      await expect(authorPage.getByText('Owner: E2E Works Director', { exact: false }).first()).toBeVisible();

      // A decline publishes its reason and enters the ledger (`FEAT-008`).
      const declined = await publishIssue(authorPage, 'decline');
      await openComposer(staffPage, ward, declined);
      await staffPage.getByLabel('Decline', { exact: true }).check();
      await staffPage
        .getByLabel('Reason', { exact: true })
        .fill('The campaign is not funding this in the current quarter, and the reason is published in full.');
      await staffPage.getByRole('button', { name: 'Publish decision', exact: true }).click();
      await expect(
        staffPage.getByText(`The decision on ${declined} is published.`, { exact: true }),
      ).toBeVisible();

      await authorPage.goto(`/s/${declined}`);
      await expect(authorPage.getByText('The campaign declined this', { exact: true })).toBeVisible();
      await expect(
        authorPage.getByText('The campaign is not funding this in the current quarter, and the reason is published in full.'),
      ).toBeVisible();

      await authorPage.goto(`/declined?ward=${ward}`);
      await expect(authorPage.getByText(declined, { exact: false }).first()).toBeVisible();
      await expect(authorPage.getByText('Declined', { exact: true }).first()).toBeVisible();
      await expect(
        authorPage.getByText('The campaign is not funding this in the current quarter, and the reason is published in full.'),
      ).toBeVisible();

      // A refer names the body that holds the power and says the campaign is not it.
      const referred = await publishIssue(authorPage, 'refer');
      await openComposer(staffPage, ward, referred);
      await staffPage.getByLabel('Refer', { exact: true }).check();
      await staffPage
        .getByLabel('Authority that holds the power', { exact: true })
        .fill('Oyo State Ministry of Works');
      await staffPage
        .getByLabel('Reason', { exact: true })
        .fill('The state ministry holds the budget line and the power to act on this road.');
      await staffPage.getByRole('button', { name: 'Publish decision', exact: true }).click();
      await expect(
        staffPage.getByText(`The decision on ${referred} is published.`, { exact: true }),
      ).toBeVisible();

      await authorPage.goto(`/s/${referred}`);
      await expect(
        authorPage.getByText('Referred to Oyo State Ministry of Works', { exact: true }),
      ).toBeVisible();
      await expect(
        authorPage.getByText(
          'The campaign cannot act on this itself. Responsibility sits with Oyo State Ministry of Works.',
        ),
      ).toBeVisible();

      // `EVT-026` for the three publications above.
      expect(staffAnalyticsRows(staff.staffId, ['decision_published'])).toHaveLength(3);
    } finally {
      await authorPage.context().close();
      await staffPage.context().close();
    }
  });

  test('screens/16, screens/07: a revision publishes over the live decision and keeps the earlier answer visible', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const authorPage = await freshPage(browser);
    const staffPage = await freshPage(browser);
    try {
      const ward = await authorInOwnWard(authorPage);
      const staff = createResponseStaffAccount(
        uniqueTelephone().slice(-6),
        STAFF_PASSWORDS.response,
      );
      await signInStaffAccount(staffPage, staff);

      const reference = await publishIssue(authorPage, 'revision');
      await openComposer(staffPage, ward, reference);
      await staffPage.getByLabel('Decline', { exact: true }).check();
      await staffPage
        .getByLabel('Reason', { exact: true })
        .fill('The campaign is not funding this in the current quarter, and the reason is published in full.');
      await staffPage.getByRole('button', { name: 'Publish decision', exact: true }).click();
      await expect(
        staffPage.getByText(`The decision on ${reference} is published.`, { exact: true }),
      ).toBeVisible();

      // `C-044`: a change of answer is a revision, and the earlier version stays readable beneath it.
      await openComposer(staffPage, ward, reference);
      await expect(staffPage.getByText(/Version 1 was published/)).toBeVisible();
      await publishCommit(staffPage, {
        owner: 'E2E Works Director',
        reason: 'On review the campaign can fund this from the education vote, so the answer is revised.',
        date: dateFromToday(200),
      });
      await expect(
        staffPage.getByText(`The decision on ${reference} is published.`, { exact: true }),
      ).toBeVisible();

      await authorPage.goto(`/s/${reference}`);
      await expect(authorPage.getByText('The campaign committed to this', { exact: true })).toBeVisible();
      await expect(authorPage.getByText('Earlier decision', { exact: true })).toBeVisible();
      await expect(
        authorPage.getByText(
          'The campaign is not funding this in the current quarter, and the reason is published in full.',
        ),
      ).toBeVisible();
      await expect(
        authorPage.getByText('On review the campaign can fund this from the education vote, so the answer is revised.'),
      ).toBeVisible();
    } finally {
      await authorPage.context().close();
      await staffPage.context().close();
    }
  });

  test('screens/16: validation, a past target date, and the draft reservation are stated and reversible', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const authorPage = await freshPage(browser);
    const staffPage = await freshPage(browser);
    try {
      const ward = await authorInOwnWard(authorPage);
      const staff = createResponseStaffAccount(
        uniqueTelephone().slice(-6),
        STAFF_PASSWORDS.response,
      );
      await signInStaffAccount(staffPage, staff);
      const reference = await publishIssue(authorPage, 'draft');

      await openComposer(staffPage, ward, reference);

      // Every missing field is named, and nothing is published.
      await staffPage.getByLabel('Commit', { exact: true }).check();
      await staffPage.getByRole('button', { name: 'Review the commitment', exact: true }).click();
      await expect(staffPage.locator('#owner-error')).toHaveText(
        'A commitment needs the person answerable for delivery.',
      );
      await expect(staffPage.locator('#costBand-error')).toHaveText('A commitment needs a cost band.');
      await expect(staffPage.locator('#targetDate-error')).toHaveText('A commitment needs a target date.');
      await expect(staffPage.locator('#reason-error')).toHaveText('Say why this answer is the right one.');

      // A date before today is refused, because a promise due yesterday is a refusal wearing a promise.
      await staffPage.getByLabel('Owner', { exact: true }).fill('E2E Works Director');
      await staffPage.getByLabel('Cost band', { exact: true }).selectOption('5m_to_20m');
      await staffPage.getByLabel('Target date', { exact: true }).fill(dateFromToday(-1));
      await staffPage.getByLabel('Pillar', { exact: true }).selectOption('education');
      await staffPage.getByLabel('Reason', { exact: true }).fill('This would be delivered next year.');
      await staffPage.getByRole('button', { name: 'Review the commitment', exact: true }).click();
      await expect(staffPage.getByRole('heading', { name: 'Publish this commitment?' })).toBeVisible();
      await staffPage.getByRole('button', { name: 'Publish the commitment', exact: true }).click();
      await expect(
        staffPage.getByText('A commitment cannot be dated before today. Choose a later date.'),
      ).toBeVisible();

      // The draft reserves the case for its author (`C-041`, `C-042`) and records `EVT-048`.
      await staffPage.getByLabel('Decline', { exact: true }).check();
      await staffPage
        .getByLabel('Reason', { exact: true })
        .fill('The campaign is not funding this in the current quarter.');
      await staffPage.getByRole('button', { name: 'Save draft', exact: true }).click();
      await expect(
        staffPage.getByText('The draft is saved and the case is reserved for you for twenty-four hours.'),
      ).toBeVisible();
      // The notice names the reservation; the banner is re-read with the page below.
      await expect(staffPage.getByText('Reserved until', { exact: false })).toBeVisible();
      expect(staffAnalyticsRows(staff.staffId, ['decision_draft_saved'])).toHaveLength(1);

      await staffPage.goto(`/admin/queue?area=${encodeURIComponent(`ward:${ward}`)}`);
      await expect(staffPage.getByText('Your draft, reserved until', { exact: false })).toBeVisible();

      // The reservation is released in one step, and the case becomes open to a colleague.
      await openComposer(staffPage, ward, reference);
      await expect(staffPage.getByText('You hold this case until', { exact: false })).toBeVisible();
      await staffPage.getByRole('button', { name: 'Release my reservation', exact: true }).click();
      await expect(
        staffPage.getByText('The reservation is released. A colleague may take the case now.'),
      ).toBeVisible();
      await expect(staffPage.getByText('You hold this case until', { exact: false })).toHaveCount(0);

      // With the case free, the decision publishes.
      await staffPage.getByLabel('Decline', { exact: true }).check();
      await staffPage
        .getByLabel('Reason', { exact: true })
        .fill('The campaign is not funding this in the current quarter.');
      await staffPage.getByRole('button', { name: 'Publish decision', exact: true }).click();
      await expect(
        staffPage.getByText(`The decision on ${reference} is published.`, { exact: true }),
      ).toBeVisible();

      // `EVT-028` only fires when a commitment changes status; the register has no status-change
      // control in this phase (#247), so the event is not expected here.
      expect(staffAnalyticsRows(staff.staffId, ['commitment_status_changed'])).toHaveLength(0);
    } finally {
      await authorPage.context().close();
      await staffPage.context().close();
    }
  });
});
