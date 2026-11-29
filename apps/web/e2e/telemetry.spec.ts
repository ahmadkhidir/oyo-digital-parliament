/**
 * Telemetry gate — every Phase 2 `EVT` the browser can reach fires once with a schema-valid payload
 * and no personal data (`C-089`, `analytics.md`, `NFR-028`).
 *
 * The browser reaches `EVT-010`, `EVT-012`, `EVT-015`, `EVT-016`, `EVT-026` and `EVT-048`. The rows are
 * read from the durable sink and checked against the domain's own taxonomy rather than a second copy
 * of the allowed keys: every key is declared, every value satisfies its kind, every enum member is one
 * the taxonomy names, and `findPersonalDataFindings` finds no name, telephone number, free text or
 * nested value.
 *
 * Three Phase 2 events are not reachable in this phase, and each is reported rather than passed:
 *
 * - `EVT-011`, `EVT-014`, `EVT-039`, `EVT-040` belong to the Similar Submission sheet, which only opens
 *   while `similar_submission_suggestions` is on. The release gate keeps it off until `NFR-050`
 *   passes, and no labelled set exists (#233).
 * - `EVT-013` is the domain's publication-refusal event; the browser validates the form before the
 *   domain is called, so the only reachable refusal is the rate limiter, which this suite cannot
 *   lower for one flow without changing every other flow's budget. The domain suite owns that path.
 * - `EVT-017` (backing voided) needs the anomaly review case state, which the specification does not
 *   declare yet (#235), and `EVT-028` needs a commitment status-change surface, which no screen
 *   offers in this phase (#247).
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

import {
  analyticsEventDefinition,
  findPersonalDataFindings,
  type AnalyticsEventName,
  type AnalyticsPropertyKind,
} from '@odp/domain';

import {
  analyticsRowsFor,
  createResponseStaffAccount,
  giveMemberOwnWard,
  memberIdForTelephone,
  staffAnalyticsRows,
  type AnalyticsRow,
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

/** One value's conformance to the kind the taxonomy declared for it. */
function conformsToKind(value: string | number | boolean, kind: AnalyticsPropertyKind): boolean {
  switch (kind.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= kind.min &&
        (kind.max === undefined || value <= kind.max)
      );
    case 'enum':
      return typeof value === 'string' && kind.values.includes(value);
    case 'token':
      return typeof value === 'string' && /^[a-z0-9_.:-]+$/.test(value) && value.length <= kind.maxLength;
    case 'identifier':
      return typeof value === 'string' && new RegExp(`^${kind.prefix}_[0-9A-Z]{4,26}$`).test(value);
    case 'quarter':
      return typeof value === 'string' && /^[0-9]{4}-Q[1-4]$/.test(value);
  }
}

/**
 * Assert every row is a valid taxonomy event and carries no personal data.
 *
 * @param rows - The stored rows under test.
 * @param sensitive - Values that must not appear anywhere in a property bag.
 * @returns The event names seen.
 */
function assertValidRows(
  rows: readonly AnalyticsRow[],
  sensitive: readonly string[],
): readonly string[] {
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    const definition = analyticsEventDefinition(row.event_name as AnalyticsEventName);
    expect(definition).toBeDefined();
    if (definition === undefined) throw new Error(`${row.event_name} is not in the taxonomy`);
    expect(definition.evt).toMatch(/^EVT-[0-9]{3}$/);
    expect(row.event_name).toBe(definition.name);
    expect(row.platform).toBe('web');
    expect(row.app_version).toMatch(/^[0-9]{4}\.[0-9]{1,2}\.[0-9]+$/);
    expect(row.locale).toBe('en-NG');
    expect(row.session_id).toMatch(/^ses_[0-9A-Z]{4,26}$/);
    expect(row.event_id).toMatch(/^evt_[0-9A-Z]{4,26}$/);

    // Exactly the declared properties, each satisfying its declared kind.
    expect(Object.keys(row.properties).sort()).toEqual(Object.keys(definition.properties).sort());
    for (const [key, kind] of Object.entries(definition.properties)) {
      const value = row.properties[key];
      expect(value, `${row.event_name}.${key}`).toBeDefined();
      expect(
        conformsToKind(value as string | number | boolean, kind as AnalyticsPropertyKind),
        `${row.event_name}.${key}`,
      ).toBe(true);
    }

    // The product rule, checked independently of the envelope: nothing personal and no prose.
    expect(findPersonalDataFindings(row.properties)).toEqual([]);
    const serialized = JSON.stringify(row.properties);
    for (const value of sensitive) {
      expect(value.length).toBeGreaterThan(0);
      expect(serialized).not.toContain(value);
    }
  }
  return rows.map((row) => row.event_name);
}

test.describe('Phase 2 telemetry', () => {
  test('the reachable submission, backing and decision events are schema-valid and carry no person', async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const authorPage = await freshPage(browser);
    const backerPage = await freshPage(browser);
    const staffPage = await freshPage(browser);
    try {
      // The author: a draft (`EVT-010`) and two publications (`EVT-012`).
      const author = resident();
      await registerResident(authorPage, author);
      await expect(authorPage).toHaveURL(/\/join\/ward$/);
      const authorId = memberIdForTelephone(author.telephone);
      giveMemberOwnWard(authorId, uniqueTelephone().slice(-6));

      await authorPage.goto('/submit');
      await authorPage.getByLabel('A proposal', { exact: true }).check();
      await authorPage
        .getByLabel('What is happening, or what should happen', { exact: true })
        .fill('E2E telemetry draft: the street light outside the primary school has been out for a month.');
      await authorPage.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
      await authorPage.getByLabel('Cost band', { exact: true }).selectOption('under_5m');
      await authorPage
        .getByLabel('Who would have to act?', { exact: true })
        .fill('Ibadan North Local Government');
      await authorPage.getByRole('button', { name: 'Save and finish later', exact: true }).click();
      await expect(authorPage.getByText('Your draft is saved. It stays private for thirty days.')).toBeVisible();
      await authorPage.getByRole('button', { name: 'Discard this draft', exact: true }).click();
      await expect(authorPage.getByText('Your draft was discarded.')).toBeVisible();

      const bodies: string[] = [];
      const references: string[] = [];
      for (const label of ['first', 'second']) {
        const body = `E2E telemetry ${label} ${uniqueTelephone().slice(-6)}: the market road has no drainage and floods the stalls.`;
        bodies.push(body);
        await authorPage.goto('/submit?fresh=1');
        await authorPage.getByLabel('An issue', { exact: true }).check();
        await authorPage.getByLabel('What is happening, or what should happen', { exact: true }).fill(body);
        await authorPage.getByLabel('Pillar', { exact: true }).selectOption('infrastructure');
        await authorPage.getByLabel('Where is it?', { exact: true }).fill('Agbowo market, Ibadan North');
        await authorPage.getByRole('button', { name: 'Publish', exact: true }).click();
        await expect(authorPage.getByText('Your submission is on the record', { exact: true })).toBeVisible();
        references.push(await publishedReference(authorPage));
      }

      // The backer: one backing (`EVT-015`), then its withdrawal (`EVT-016`).
      const backer = resident();
      await registerResident(backerPage, backer);
      await expect(backerPage).toHaveURL(/\/join\/ward$/);
      const backerId = memberIdForTelephone(backer.telephone);
      giveMemberOwnWard(backerId, uniqueTelephone().slice(-6));
      await backerPage.goto(`/s/${references[0]}`);
      await backerPage.getByRole('button', { name: 'Back this', exact: true }).click();
      await expect(
        backerPage.getByText('Your backing is recorded. The count has gone up by one.', { exact: true }),
      ).toBeVisible();
      await backerPage.getByRole('button', { name: 'Withdraw backing', exact: true }).click();
      await expect(
        backerPage.getByText('Your backing is withdrawn. The count has gone down by one.', { exact: true }),
      ).toBeVisible();

      // The decision: one draft save (`EVT-048`) and one publication (`EVT-026`).
      const staff = createResponseStaffAccount(uniqueTelephone().slice(-6), STAFF_PASSWORDS.response);
      await signInStaffAccount(staffPage, staff);
      await staffPage.goto(`/admin/queue/${references[1]}/decide`);
      await staffPage.getByLabel('Decline', { exact: true }).check();
      await staffPage
        .getByLabel('Reason', { exact: true })
        .fill('The campaign is not funding this in the current quarter.');
      await staffPage.getByRole('button', { name: 'Save draft', exact: true }).click();
      await expect(
        staffPage.getByText('The draft is saved and the case is reserved for you for twenty-four hours.'),
      ).toBeVisible();
      // The reservation banner is part of the server render; it is read on the next navigation.
      await staffPage.goto(`/admin/queue/${references[1]}/decide`);
      await expect(staffPage.getByText('You hold this case until', { exact: false })).toBeVisible();
      await staffPage.getByRole('button', { name: 'Release my reservation', exact: true }).click();
      await expect(
        staffPage.getByText('The reservation is released. A colleague may take the case now.'),
      ).toBeVisible();
      await staffPage.getByLabel('Decline', { exact: true }).check();
      await staffPage
        .getByLabel('Reason', { exact: true })
        .fill('The campaign is not funding this in the current quarter.');
      await staffPage.getByRole('button', { name: 'Publish decision', exact: true }).click();
      await expect(
        staffPage.getByText(`The decision on ${references[1]} is published.`, { exact: true }),
      ).toBeVisible();

      const sensitive = [
        author.fullName,
        author.displayName,
        author.telephone,
        backer.fullName,
        backer.displayName,
        backer.telephone,
        ...bodies,
      ];

      const authorRows = analyticsRowsFor(authorId, [
        'submission_drafted',
        'submission_published',
      ]);
      const authorEvents = assertValidRows(authorRows, sensitive);
      expect(authorEvents.filter((name) => name === 'submission_drafted')).toHaveLength(1);
      expect(authorEvents.filter((name) => name === 'submission_published')).toHaveLength(2);

      const backerEvents = assertValidRows(
        analyticsRowsFor(backerId, ['backing_recorded', 'backing_withdrawn']),
        sensitive,
      );
      expect(backerEvents.filter((name) => name === 'backing_recorded')).toHaveLength(1);
      expect(backerEvents.filter((name) => name === 'backing_withdrawn')).toHaveLength(1);

      const staffEvents = assertValidRows(
        staffAnalyticsRows(staff.staffId, ['decision_draft_saved', 'decision_published']),
        sensitive,
      );
      expect(staffEvents.filter((name) => name === 'decision_draft_saved')).toHaveLength(1);
      expect(staffEvents.filter((name) => name === 'decision_published')).toHaveLength(1);
    } finally {
      await authorPage.context().close();
      await backerPage.context().close();
      await staffPage.context().close();
    }
  });
});
