/**
 * Progressive enhancement — the public record and the submission form with scripting disabled
 * (`apps/web/AGENTS.md` Discipline; `screens/01`, `screens/06`, `screens/07`, `screens/08`,
 * `screens/09`, `screens/13`).
 *
 * Every public read returns its primary content as server HTML, and a form posts as a plain request
 * before any enhancement. This flow opens a context with JavaScript disabled and proves both: the
 * record pages render their content, the search GET form returns results, and a submission publishes
 * through the same server action the enhanced form uses.
 */
import { expect, test } from '@playwright/test';

import { giveMemberOwnWard, memberIdForTelephone } from './support/database';
import { runAddress, uniqueTelephone } from './support/environment';
import { registerResident, resident } from './support/member';
import { publishedReference } from './support/submission';

test.describe('no scripting', () => {
  test('screens/01, 06, 07, 08, 09, 13: the record reads and a submission publishes without JavaScript', async ({
    browser,
  }) => {
    test.setTimeout(180_000);

    // The account and one published submission are made in an enhanced context; the no-script
    // context then receives that session and proves the same routes work without hydration.
    const setupContext = await browser.newContext({
      extraHTTPHeaders: { 'x-forwarded-for': runAddress() },
      locale: 'en-NG',
      timezoneId: 'Africa/Lagos',
    });
    const setup = await setupContext.newPage();
    let reference = '';
    try {
      const person = resident();
      await registerResident(setup, person);
      await expect(setup).toHaveURL(/\/join\/ward$/);
      giveMemberOwnWard(memberIdForTelephone(person.telephone), uniqueTelephone().slice(-6));

      await setup.goto('/submit');
      await setup.getByLabel('An issue', { exact: true }).check();
      await setup
        .getByLabel('What is happening, or what should happen', { exact: true })
        .fill('E2E no-script seed: the borehole at the primary school has been dry since March.');
      await setup.getByLabel('Pillar', { exact: true }).selectOption('education');
      await setup.getByLabel('Where is it?', { exact: true }).fill('Ilora, Afijio');
      await setup.getByRole('button', { name: 'Publish', exact: true }).click();
      await expect(setup.getByText('Your submission is on the record', { exact: true })).toBeVisible();
      reference = await publishedReference(setup);
      expect(reference).toMatch(/^ODP-\d{6}$/);

      const state = await setupContext.storageState();
      const plainContext = await browser.newContext({
        javaScriptEnabled: false,
        storageState: state,
        extraHTTPHeaders: { 'x-forwarded-for': runAddress() },
        locale: 'en-NG',
        timezoneId: 'Africa/Lagos',
      });
      const plain = await plainContext.newPage();
      try {
        // The record home renders its primary content: the heading, the panel and the way in.
        await plain.goto('/');
        await expect(plain.getByRole('heading', { name: 'Your ward, on the record' })).toBeVisible();
        await expect(plain.getByRole('heading', { name: 'What your ward has asked for', level: 2 })).toBeVisible();
        await expect(plain.getByRole('link', { name: 'Open the commitment register', exact: true })).toBeVisible();

        // The submission page renders the words, the status and the discussion state.
        await plain.goto(`/s/${reference}`);
        await expect(plain.getByText('Awaiting a decision', { exact: true }).first()).toBeVisible();
        await expect(
          plain.getByText('The borehole at the primary school has been dry since March.'),
        ).toBeVisible();
        await expect(plain.getByText('No comments have been posted on this submission.')).toBeVisible();

        // The register and the ledger render their headings and notes.
        await plain.goto('/commitments');
        await expect(
          plain.getByRole('heading', { name: 'Every commitment the campaign has made' }),
        ).toBeVisible();
        await expect(plain.getByText('Read the declined and unanswered ledger', { exact: true })).toBeVisible();
        await plain.goto('/declined');
        await expect(
          plain.getByRole('heading', { name: 'What the campaign declined, did not answer or withheld' }),
        ).toBeVisible();
        await expect(
          plain.getByText('These figures reconcile with the published answer rate. Out-of-area submissions are excluded.'),
        ).toBeVisible();

        // My Record renders the private account and the member's submission as server HTML. A route
        // boundary must not strand a no-scripting reader on its fallback.
        await plain.goto('/me');
        await expect.soft(plain.getByRole('heading', { name: 'My Record', level: 1 })).toBeVisible();
        await expect.soft(plain.getByText(reference, { exact: false }).first()).toBeVisible();

        // The search form is a plain GET: it submits and returns the indexed submission.
        await plain.goto('/');
        await plain.getByLabel('Search the record', { exact: true }).fill('borehole');
        await plain.getByRole('button', { name: 'Search', exact: true }).click();
        await expect(plain).toHaveURL(/\?q=borehole/);
        await expect(plain.getByText(reference, { exact: false }).first()).toBeVisible();

        // The form posts through the server action with no client runtime.
        await plain.goto('/submit?fresh=1');
        await plain.getByLabel('An issue', { exact: true }).check();
        await plain
          .getByLabel('What is happening, or what should happen', { exact: true })
          .fill('E2E no-script publish: the market road floods every rainy season and the stalls are lost.');
        await plain.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
        await plain.getByLabel('Where is it?', { exact: true }).fill('Agbowo market, Ibadan North');
        await plain.getByRole('button', { name: 'Publish', exact: true }).click();
        await expect(plain.getByText('Your submission is on the record', { exact: true })).toBeVisible();
      } finally {
        await plainContext.close();
      }
    } finally {
      await setupContext.close();
    }
  });
});
