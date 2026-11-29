/**
 * Flow 3 — backing an existing proposal (`FEAT-005`; `screens/07` against `C-017`, `C-018`,
 * `C-023`, `EVT-015`, `EVT-016`).
 *
 * The gate exercises the backing summary's three facts together — the distinct count, the ward spread
 * and the Checked share — because the specification says the count is never weighted and the trust
 * behind it must be readable. It also covers the two refusals the screen declares: the author is shown
 * as author rather than as a backer, and a member whose ward is unresolved is asked to confirm it
 * first. A signed-out visitor sees the sign-in prompt instead of the control.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import {
  analyticsRowsFor,
  giveMemberOwnWard,
  markMemberChecked,
  memberIdForTelephone,
} from './support/database';
import { runAddress, uniqueTelephone } from './support/environment';
import { registerResident, resident, type Resident } from './support/member';
import { publishedReference } from './support/submission';

/** A page with its own source address (`NFR-027`). */
async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': runAddress() },
    locale: 'en-NG',
    timezoneId: 'Africa/Lagos',
  });
  return context.newPage();
}

/** Register a resident, place them in a fresh ward, and return their identifier. */
async function residentInOwnWard(page: Page): Promise<{ readonly person: Resident; readonly id: string }> {
  const person = resident();
  await registerResident(page, person);
  await expect(page).toHaveURL(/\/join\/ward$/);
  const id = memberIdForTelephone(person.telephone);
  giveMemberOwnWard(id, uniqueTelephone().slice(-6));
  return { person, id };
}

/** Publish an issue through the form and return its public reference. */
async function publishIssue(page: Page): Promise<string> {
  const body = `E2E backing target ${uniqueTelephone().slice(-6)}: the only road into the community floods after every heavy rain.`;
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

test.describe('FEAT-005 backing', () => {
  test('screens/07: backers from two wards change the count, the spread and the Checked share; withdraw reverses it', async ({
    browser,
  }) => {
    test.setTimeout(180_000);

    const authorPage = await freshPage(browser);
    const checkedPage = await freshPage(browser);
    const otherPage = await freshPage(browser);
    const signedOutPage = await freshPage(browser);
    try {
      await residentInOwnWard(authorPage);
      const reference = await publishIssue(authorPage);

      // The author is shown as author, never given a back control (`FEAT-005` edge case).
      await authorPage.goto(`/s/${reference}`);
      await expect(
        authorPage.getByText(
          'You wrote this submission, so the record shows you as its author rather than as a backer.',
        ),
      ).toBeVisible();
      await expect(authorPage.getByRole('button', { name: 'Back this', exact: true })).toHaveCount(0);

      // A signed-out visitor gets the sign-in prompt rather than a control that cannot attribute them.
      await signedOutPage.goto(`/s/${reference}`);
      await expect(signedOutPage.getByText('Sign in to back this submission.', { exact: true })).toBeVisible();

      // The Checked backer: a residence review has accepted this member.
      const checked = await residentInOwnWard(checkedPage);
      markMemberChecked(checked.id);
      await checkedPage.goto(`/s/${reference}`);
      await expect(checkedPage.getByText('No one has backed this yet.')).toBeVisible();
      await checkedPage.getByRole('button', { name: 'Back this', exact: true }).click();
      await expect(checkedPage).toHaveURL(new RegExp(`/s/${reference}\\?st=backed$`));
      await expect(
        checkedPage.getByText('Your backing is recorded. The count has gone up by one.', { exact: true }),
      ).toBeVisible();
      await expect(checkedPage.getByText('One member backs this.')).toBeVisible();
      await expect(checkedPage.getByText('They come from one ward.')).toBeVisible();
      await expect(checkedPage.getByText('1 of 1 are Checked (100%).')).toBeVisible();
      await expect(checkedPage.getByText('You back this submission.')).toBeVisible();

      // A second member in a different ward: the count rises, the spread grows, and the share is
      // stated beside the count rather than weighting it.
      const other = await residentInOwnWard(otherPage);
      await otherPage.goto(`/s/${reference}`);
      await otherPage.getByRole('button', { name: 'Back this', exact: true }).click();
      await expect(otherPage).toHaveURL(new RegExp(`/s/${reference}\\?st=backed$`));
      await expect(otherPage.getByText('2 members back this.')).toBeVisible();
      await expect(otherPage.getByText('They come from 2 wards.')).toBeVisible();
      await expect(otherPage.getByText('1 of 2 are Checked (50%).')).toBeVisible();

      // Withdrawal removes the backing and reverses the count (`FEAT-005`).
      await checkedPage.goto(`/s/${reference}`);
      await checkedPage.getByRole('button', { name: 'Withdraw backing', exact: true }).click();
      await expect(checkedPage).toHaveURL(new RegExp(`/s/${reference}\\?st=backing_withdrawn$`));
      await expect(
        checkedPage.getByText('Your backing is withdrawn. The count has gone down by one.', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(checkedPage.getByText('One member backs this.')).toBeVisible();

      // `EVT-015` and `EVT-016` are the backing events, written for the member who acted.
      expect(analyticsRowsFor(checked.id, ['backing_recorded'])).toHaveLength(1);
      expect(analyticsRowsFor(checked.id, ['backing_withdrawn'])).toHaveLength(1);
      expect(analyticsRowsFor(other.id, ['backing_recorded'])).toHaveLength(1);
    } finally {
      await authorPage.context().close();
      await checkedPage.context().close();
      await otherPage.context().close();
      await signedOutPage.context().close();
    }
  });

  test('screens/07: a member whose ward is unresolved is asked to confirm it before backing', async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    const authorPage = await freshPage(browser);
    const unresolvedPage = await freshPage(browser);
    try {
      await residentInOwnWard(authorPage);
      const reference = await publishIssue(authorPage);

      // The member registers and leaves the ward unresolved, which is a supported state (`FEAT-002`).
      const person = resident();
      await registerResident(unresolvedPage, person);
      await expect(unresolvedPage).toHaveURL(/\/join\/ward$/);

      await unresolvedPage.goto(`/s/${reference}`);
      await expect(
        unresolvedPage.getByText(
          'Confirm your ward before backing a submission, so your support counts towards the ward it came from.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(unresolvedPage.getByRole('link', { name: 'Confirm your ward', exact: true })).toBeVisible();
      await expect(unresolvedPage.getByRole('button', { name: 'Back this', exact: true })).toHaveCount(0);
    } finally {
      await authorPage.context().close();
      await unresolvedPage.context().close();
    }
  });
});
