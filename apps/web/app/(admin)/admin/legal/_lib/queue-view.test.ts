/**
 * The legal review view model (`screens/18-legal-review.md`, `C-053`).
 *
 * The domain already decides the order, the count and the days a case is open; this suite proves the
 * view maps those facts to the sentences a reviewer reads and never invents one.
 */
import { describe, expect, it } from 'vitest';
import { catalogues } from '../../../../../messages';
import type { LegalCaseRow, LegalQueueRead } from '@odp/domain';
import { buildLegalView, type LegalViewInput } from './queue-view';

const copy = catalogues['en-NG'].staff.legal;

function row(overrides: Partial<LegalCaseRow> = {}): LegalCaseRow {
  return {
    id: 'lrv_01',
    submissionId: 'sub_01',
    commentId: null,
    heldText: 'A held submission.',
    requestedByDisplayName: 'Seun A.',
    reason: 'Names a company.',
    status: 'open',
    requestedAt: '2026-11-18T10:40:00Z',
    daysOpen: 0,
    ...overrides,
  };
}

function queue(cases: readonly LegalCaseRow[], overrides: Partial<LegalQueueRead> = {}): LegalQueueRead {
  return {
    ok: true,
    openCount: cases.filter((entry) => entry.status === 'open').length,
    reviewerAvailable: true,
    cases,
    nextCursor: null,
    ...overrides,
  };
}

function build(overrides: Partial<LegalViewInput> = {}) {
  return buildLegalView({
    copy,
    locale: 'en-NG',
    queue: queue([row()]),
    asAt: '2026-11-19T09:00:00Z',
    activeFilter: 'open',
    caseHref: (id) => `/admin/legal?status=open&case=${id}`,
    nextHref: (cursor) => `/admin/legal?status=open&cursor=${cursor}`,
    filterHref: (status) => `/admin/legal?status=${status}`,
    ...overrides,
  });
}

describe('buildLegalView', () => {
  it('names the case type, the status and the days it has been open', () => {
    const view = build({
      queue: queue([row({ id: 'lrv_02', commentId: 'cmt_01', status: 'withheld', daysOpen: 1 })]),
      activeFilter: 'withheld',
    });

    const entry = view.cases[0]!;
    expect(entry.caseType).toBe('comment');
    expect(entry.statusLabel).toBe(copy.statuses.withheld);
    expect(entry.daysOpenText).toBe(copy.daysOpenOne);
    expect(entry.canDecide).toBe(false);
    expect(entry.canRestore).toBe(true);
  });

  it('reads an open case as awaiting a decision with the three decisions available', () => {
    const entry = build({ queue: queue([row({ daysOpen: 4 })]) }).cases[0]!;
    expect(entry.statusLabel).toBe(copy.statuses.open);
    expect(entry.daysOpenText).toBe('4 days open');
    expect(entry.canDecide).toBe(true);
    expect(entry.canRestore).toBe(false);
  });

  it('tells a restored case from a first clear from the decision just recorded', () => {
    const cleared = build({
      queue: queue([row({ status: 'cleared' })]),
      activeFilter: 'cleared',
      decided: 'cleared',
    });
    expect(cleared.stateNotice?.heading).toBe(copy.states.cleared.heading);

    const restored = build({
      queue: queue([row({ status: 'cleared' })]),
      activeFilter: 'cleared',
      decided: 'restored',
    });
    expect(restored.stateNotice?.heading).toBe(copy.states.restored.heading);
  });

  it('has no outcome panel for an open case', () => {
    expect(build().stateNotice).toBeNull();
  });

  it('reads a declared hold as a category sentence and a report in its own words', () => {
    const declared = build({
      queue: queue([row({ reason: 'AUTHOR_DECLARED_NAMED_ENTITY' })]),
    }).cases[0]!;
    expect(declared.reason).toBe(copy.reasonCategories.AUTHOR_DECLARED_NAMED_ENTITY);

    const reported = build({
      queue: queue([row({ reason: 'This names a company and accuses it of fraud.' })]),
    }).cases[0]!;
    expect(reported.reason).toBe('This names a company and accuses it of fraud.');
  });

  it('marks the active filter and points the others at their status', () => {
    const view = build({ activeFilter: 'takedown' });
    expect(view.filters.map((filter) => filter.current)).toEqual([false, false, false, true]);
    expect(view.filters.at(-1)?.href).toBe('/admin/legal?status=takedown');
  });

  it('states the queue is empty only when the read found no case', () => {
    expect(build({ queue: queue([]) }).empty).toBe(true);
    expect(build().empty).toBe(false);
  });
});
