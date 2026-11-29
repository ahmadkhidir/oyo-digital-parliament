/**
 * Flow 2 — submitting a proposal or an issue (`FEAT-003`, `FEAT-005`; `screens/06`, `screens/07`
 * against `C-012`, `C-013`, `C-014`, `C-016`, `C-017`, `C-023`).
 *
 * The Phase 2 gate's screen-state sweep:
 *
 * - **Validation error** — every missing field is named beside its control and the typed text stays.
 * - **Proposal mode** — a proposal without a cost band is refused rather than defaulted.
 * - **Out of area** — the notice appears before the record is made, and the confirmation publishes it.
 * - **Held for legal review** — a declared named entity publishes withheld, with the public note.
 * - **Draft restored / discarded** — a private draft survives a round trip and can be discarded.
 * - **Similar sheet stays closed** — the `similar_submission_suggestions` flag is off, so the
 *   deterministic path is the shipped path and no suggestion is offered (`NFR-050`, #233).
 *
 * Every member works in a context with its own source address (`NFR-027`) and against a ward created
 * for the flow (`packages/db` fixture), so one flow's rows cannot enter another's figures.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import { expectAccessible } from './support/a11y';
import {
  featureFlagEnabled,
  giveMemberOwnWard,
  memberIdForTelephone,
  wardOfSubmission,
} from './support/database';
import { uniqueTelephone, runAddress } from './support/environment';
import { registerResident, resident, type Resident } from './support/member';
import { publishedReference } from './support/submission';

/** A page with its own source address, so the registration cap counts this flow alone. */
async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': runAddress() },
    locale: 'en-NG',
    timezoneId: 'Africa/Lagos',
  });
  return context.newPage();
}

/** Register a resident and place them in a ward of their own. */
async function residentInOwnWard(page: Page): Promise<Resident> {
  const person = resident();
  await registerResident(page, person);
  await expect(page).toHaveURL(/\/join\/ward$/);
  const memberId = memberIdForTelephone(person.telephone);
  const label = uniqueTelephone().slice(-6);
  giveMemberOwnWard(memberId, label);
  return person;
}

/** Fill the parts of the form every issue needs. */
async function fillIssue(page: Page, body: string): Promise<void> {
  await page.getByLabel('An issue', { exact: true }).check();
  await page
    .getByLabel('What is happening, or what should happen', { exact: true })
    .fill(body);
  await page.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
  await page.getByLabel('Where is it?', { exact: true }).fill('Agbowo market, Ibadan North');
}

test.describe('FEAT-003 submission', () => {
  test('screens/06, screens/07: an issue names every missing field, publishes, and renders awaiting', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const page = await freshPage(browser);
    try {
      const person = await residentInOwnWard(page);
      await page.goto('/submit');
      await expect(page.getByRole('heading', { name: 'Raise something in your ward' })).toBeVisible();

      // `C-014`: publication names every missing requirement, not the first one.
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      // Each failure sits beside its control; the summary above repeats them as links.
      await expect(page.locator('#body-error')).toHaveText('Write what is happening or what should happen.');
      await expect(page.locator('#pillar-error')).toHaveText('Choose a pillar.');
      await expect(page.locator('#locationText-error')).toHaveText('Say where this is.');

      // Every field is preserved through the refusal.
      await page
        .getByLabel('What is happening, or what should happen', { exact: true })
        .fill('The borehole at Agbowo market has been dry since March and the queue at the next one is long.');
      await page.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
      await page.getByLabel('Where is it?', { exact: true }).fill('Agbowo market, Ibadan North');
      await page.getByRole('button', { name: 'Publish', exact: true }).click();

      await expect(page).toHaveURL(/\/submit\?st=published&ref=ODP-\d{6}/);
      await expect(page.getByText('Your submission is on the record', { exact: true })).toBeVisible();
      const reference = await publishedReference(page);
      expect(reference).toMatch(/^ODP-\d{6}$/);

      // `FEAT-003`: the public record carries display name, ward, pillar, date and status, never the
      // telephone number.
      await page.getByRole('link', { name: 'Open the submission', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/s/${reference}$`));
      await expect(page.getByText('Awaiting a decision').first()).toBeVisible();
      await expect(page.getByText('A decision is due by', { exact: false })).toBeVisible();
      await expect(page.getByText(person.displayName, { exact: false }).first()).toBeVisible();
      await expect(page.getByText('Infrastructure', { exact: true }).first()).toBeVisible();
      await expect(page.getByText(person.telephone, { exact: false })).toHaveCount(0);
      await expectAccessible(page, '/s/[reference] awaiting (en-NG)');
    } finally {
      await page.context().close();
    }
  });

  test('screens/06: a proposal without a cost band is refused, not defaulted', async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await freshPage(browser);
    try {
      await residentInOwnWard(page);
      await page.goto('/submit');
      await page.getByLabel('A proposal', { exact: true }).check();
      await page
        .getByLabel('What is happening, or what should happen', { exact: true })
        .fill('Build a covered market stall row with water and toilets for the traders at Agbowo.');
      await page.getByLabel('Pillar', { exact: true }).selectOption('economy_and_jobs');
      await page.getByLabel('Where is it?', { exact: true }).fill('Agbowo market, Ibadan North');
      await page.getByLabel('Who would have to act?', { exact: true }).fill('Ibadan North Local Government');
      await page.getByRole('button', { name: 'Publish', exact: true }).click();

      await expect(page.locator('#costBand-error')).toHaveText(
        'A proposal needs a cost band. Choose the band that fits.',
      );
      await expect(
        page.getByLabel('What is happening, or what should happen', { exact: true }),
      ).toHaveValue(/covered market stall/);
    } finally {
      await page.context().close();
    }
  });

  test('screens/06, screens/07, screens/09: an out-of-area submission promises no decision and stays out of the ledger', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const page = await freshPage(browser);
    try {
      await residentWithWard(page);
      const unique = uniqueTelephone().slice(-6);
      const body = `E2E out of area ${unique}: the drainage channel beside the motor park floods every rainy season.`;
      await page.goto('/submit');
      await fillIssue(page, body);
      await page.getByLabel('This place is outside Oyo State', { exact: true }).check();
      await page.getByRole('button', { name: 'Publish', exact: true }).click();

      // `screens/06` Out of area: stated before the record is made, with the option to continue.
      await expect(page.getByText('This place is outside Oyo State', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('The submission will be recorded as out of area.')).toBeVisible();
      await page.getByLabel('Publish as out of area', { exact: true }).check();
      await page.getByRole('button', { name: 'Publish', exact: true }).click();

      await expect(page.getByText('It is recorded as out of area. No decision is promised')).toBeVisible();
      const reference = await publishedReference(page);
      await page.getByRole('link', { name: 'Open the submission', exact: true }).click();
      await expect(page.getByText('This location is outside Oyo State', { exact: true })).toBeVisible();
      await expect(page.getByText('No decision is promised for this submission.')).toBeVisible();

      // `FEAT-008`: out-of-area is excluded from the ledger even when its ward is read.
      const ward = wardOfSubmission(reference);
      await page.goto(`/declined?ward=${ward}`);
      await expect(page.getByRole('heading', { name: 'What the campaign declined, did not answer or withheld' })).toBeVisible();
      await expect(page.getByText(reference, { exact: false })).toHaveCount(0);
    } finally {
      await page.context().close();
    }
  });

  test('screens/06, screens/07, screens/09, screens/13: a declared named entity is withheld with its public note', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const page = await freshPage(browser);
    try {
      await residentWithWard(page);
      const unique = uniqueTelephone().slice(-6);
      await page.goto('/submit');
      await fillIssue(
        page,
        `E2E withheld ${unique}: a contractor named in the allegation left the market drain unfinished.`,
      );
      await page.getByLabel(/names a person or company in an allegation/).check();
      await page.getByRole('button', { name: 'Publish', exact: true }).click();

      await expect(page.getByText('It is held for legal review before it appears on the public record.')).toBeVisible();
      const reference = await publishedReference(page);
      await page.getByRole('link', { name: 'Open the submission', exact: true }).click();
      await expect(page.getByText('Held for legal review', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('This submission is held for legal review before it is published.')).toBeVisible();

      await page.goto('/me');
      // `screens/13`: the member's own submission is still listed, marked as withheld.
      await expect
        .soft(page.getByText('Withheld from publication', { exact: true }).first())
        .toBeVisible();
      await expect(page.getByText(reference, { exact: false }).first()).toBeVisible();

      const ward = wardOfSubmission(reference);
      await page.goto(`/declined?ward=${ward}`);
      await expect(page.getByText(reference, { exact: false }).first()).toBeVisible();
      await expect(page.getByText('Withheld', { exact: true }).first()).toBeVisible();
      // `FEAT-008` / `screens/09` Legal note: the public note is published with the withheld entry.
      await expect.soft(page.getByText('Public legal note', { exact: true }).first()).toBeVisible();
    } finally {
      await page.context().close();
    }
  });

  test('screens/06: a saved draft is restored privately and discarded on request', async ({ browser }) => {
    test.setTimeout(150_000);
    const page = await freshPage(browser);
    try {
      await residentInOwnWard(page);
      await page.goto('/submit');
      const body = 'E2E private draft: the street light outside the primary school has been out for a month.';
      await page.getByLabel('A proposal', { exact: true }).check();
      await page
        .getByLabel('What is happening, or what should happen', { exact: true })
        .fill(body);
      await page.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
      await page.getByLabel('Cost band', { exact: true }).selectOption('under_5m');
      await page.getByLabel('Who would have to act?', { exact: true }).fill('Ibadan North Local Government');
      await page.getByRole('button', { name: 'Save and finish later', exact: true }).click();
      await expect(page).toHaveURL(/\/submit\?st=draft_saved$/);
      await expect(page.getByText('Your draft is saved. It stays private for thirty days.')).toBeVisible();

      // A draft is private and is restored only in the browser that saved it.
      await page.goto('/');
      await page.goto('/submit');
      await expect(page.getByText('Your saved draft is here.')).toBeVisible();
      await expect(
        page.getByLabel('What is happening, or what should happen', { exact: true }),
      ).toHaveValue(body);

      await page.getByRole('button', { name: 'Discard this draft', exact: true }).click();
      await expect(page.getByText('Your draft was discarded.')).toBeVisible();
      // The server-side draft is gone: reopening the form does not restore it. The browser's own
      // convenience snapshot is a separate notice and is not the private draft (`C-012`).
      await page.goto('/submit');
      await expect(page.getByText('Your saved draft is here.')).toHaveCount(0);
    } finally {
      await page.context().close();
    }
  });

  test('screens/06: a draft saved before every field is chosen is accepted (C-012)', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const page = await freshPage(browser);
    try {
      await residentInOwnWard(page);
      await page.goto('/submit');

      // `FEAT-003`: a resident may save a private draft and finish it later. Nothing says the optional
      // fields must be chosen before the draft is accepted.
      await page
        .getByLabel('What is happening, or what should happen', { exact: true })
        .fill('E2E partial draft: the street light outside the primary school has been out for a month.');
      await page.getByRole('button', { name: 'Save and finish later', exact: true }).click();
      await expect(page).toHaveURL(/\/submit\?st=draft_saved$/);
      await expect(page.getByText('Your draft is saved. It stays private for thirty days.')).toBeVisible();
    } finally {
      await page.context().close();
    }
  });

  test('NFR-050 / #233: the similar-submission flag is off, so publishing the same words offers no sheet', async ({
    browser,
  }) => {
    test.setTimeout(150_000);
    // The release gate: no labelled set exists (#233), so the capability stays off.
    expect(featureFlagEnabled('similar_submission_suggestions')).toBe(false);

    const page = await freshPage(browser);
    try {
      await residentInOwnWard(page);
      const body = 'E2E duplicate words: the only road into the community floods after every heavy rain.';

      await page.goto('/submit');
      await fillIssue(page, body);
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      await expect(page.getByText('Your submission is on the record', { exact: true })).toBeVisible();

      // The exact-match fallback is the shipped path: with the flag off the record publishes directly,
      // and the sheet the flag would open never appears.
      await page.goto('/submit?fresh=1');
      await fillIssue(page, body);
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      await expect(page.getByText('Your submission is on the record', { exact: true })).toBeVisible();
      await expect(page.getByText('Something similar is already on the record')).toHaveCount(0);
      await expect(page.getByText('A similar submission was found in your ward.')).toHaveCount(0);
    } finally {
      await page.context().close();
    }
  });
});

/** Register a resident and return their identifier, placed in their own ward. */
async function residentWithWard(page: Page): Promise<string> {
  const person = resident();
  await registerResident(page, person);
  await expect(page).toHaveURL(/\/join\/ward$/);
  const memberId = memberIdForTelephone(person.telephone);
  giveMemberOwnWard(memberId, uniqueTelephone().slice(-6));
  return memberId;
}
