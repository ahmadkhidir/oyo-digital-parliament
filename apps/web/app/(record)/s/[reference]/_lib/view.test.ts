/**
 * The Submission Detail view model (`screens/07-submission-detail.md`, `C-023`, `FEAT-005`).
 *
 * Each case builds the record the screen would receive and asserts the words and figures a reader
 * sees, never a class name or a component's internals.
 */
import { describe, expect, it } from 'vitest';
import type {
  SubmissionRecord,
  SubmissionRecordDecision,
  SubmissionRecordBacking,
} from '@odp/domain';
import { catalogues } from '../../../../../messages';
import { backingView, buildDetailView, decisionView, discussionView, statusOf } from './view';

const COPY = catalogues['en-NG'].submissionDetail;
const MESSAGES = catalogues['en-NG'];
const BACKING: SubmissionRecordBacking = {
  backingCount: 55,
  checkedBackingCount: 22,
  countState: 'published',
  wardSpread: [
    { wardId: 'wrd_01', count: 31 },
    { wardId: 'wrd_02', count: 24 },
  ],
};

/** The record a submission with no decision reads as. */
function record(overrides: Partial<SubmissionRecord['submission']> = {}): SubmissionRecord {
  return {
    submission: {
      id: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST',
      reference: 'ODP-004821',
      authorDisplayName: 'Seun A.',
      ward: { id: 'wrd_01', name: 'Ward IV, Agbowo', localGovernmentArea: 'Ibadan North' },
      type: 'proposal',
      body: 'The borehole at Agbowo market has been dry since March.',
      pillar: 'infrastructure',
      locationText: 'Agbowo market',
      locationScope: 'in_state',
      costBand: '5m_to_20m',
      responsibleAuthority: 'Ibadan North Local Government',
      status: 'awaiting_decision',
      source: 'web',
      submittedAt: '2026-11-18T09:40:00Z',
      backing: BACKING,
      overdue: false,
      ...overrides,
    },
    decision: null,
    supersededDecisions: [],
    commitment: null,
    legalNote: null,
    discussion: { locked: false, comments: [], nextCursor: null },
  };
}

/** A decision in the shape `C-023` returns. */
function decision(overrides: Partial<SubmissionRecordDecision> = {}): SubmissionRecordDecision {
  return {
    id: 'dec_01J9ZB1C3D5E7F9G1H3J5K7LMP',
    version: 1,
    type: 'commit',
    reason: 'The borehole is on the 2027 water programme.',
    signatoryDisplayName: 'A. Balogun',
    publishedAt: '2026-11-25T12:00:00Z',
    ...overrides,
  };
}

describe('the status badge (screens/07-submission-detail.md)', () => {
  it('reads awaiting, overdue, and each decision as its own status', () => {
    expect(statusOf(COPY, record())).toEqual({
      key: 'awaiting-decision',
      word: COPY.status.awaiting,
    });
    expect(statusOf(COPY, record({ overdue: true }))).toEqual({
      key: 'overdue',
      word: COPY.status.overdue,
    });
    for (const [type, key, word] of [
      ['commit', 'committed', COPY.status.committed],
      ['decline', 'declined', COPY.status.declined],
      ['refer', 'referred', COPY.status.referred],
    ] as const) {
      const decided = { ...record({ status: 'decided' }), decision: decision({ type }) };
      expect(statusOf(COPY, decided)).toEqual({ key, word });
    }
  });

  it('reads withheld and withdrawn from the record status', () => {
    expect(statusOf(COPY, record({ status: 'withheld' }))).toEqual({
      key: 'withheld',
      word: COPY.status.withheld,
    });
    expect(statusOf(COPY, record({ status: 'withdrawn' }))).toEqual({
      key: 'withdrawn',
      word: COPY.status.withdrawn,
    });
  });

  it('words out of area without a token shape', () => {
    expect(statusOf(COPY, record({ status: 'out_of_area' }))).toEqual({
      key: null,
      word: COPY.status.outOfArea,
    });
  });
});

describe('the record heading and states (screens/07-submission-detail.md)', () => {
  it('uses the submission’s own words as the title and states the due date', () => {
    const view = buildDetailView(MESSAGES, 'en-NG', record(), new Map(), null);
    expect(view.heading).toContain('Agbowo market');
    expect(view.body).toContain('dry since March');
    expect(view.dueDate).not.toBeNull();
    expect(view.withheld).toBe(false);
    expect(view.withdrawn).toBe(false);
    expect(view.byline).toContain('Seun A.');
  });

  it('replaces the body with the withheld heading and keeps the legal note', () => {
    const withheld = {
      ...record({ status: 'withheld', body: '' }),
      legalNote: 'Held while a legal review decides whether it can appear.',
    };
    const view = buildDetailView(MESSAGES, 'en-NG', withheld, new Map(), null);
    expect(view.heading).toBe(COPY.withheld.heading);
    expect(view.body).toBeNull();
    expect(view.legalNote).toContain('legal review');
    expect(view.withheld).toBe(true);
  });

  it('states the withdrawal date without a countdown', () => {
    const view = buildDetailView(
      MESSAGES,
      'en-NG',
      record({ status: 'withdrawn', withdrawnAt: '2026-11-20T11:02:00Z' }),
      new Map(),
      null,
    );
    expect(view.withdrawn).toBe(true);
    expect(view.dueDate).toBeNull();
    expect(view.withdrawnDate).toContain('2026');
  });

  it('gives an out-of-area record no answer countdown', () => {
    const view = buildDetailView(
      MESSAGES,
      'en-NG',
      record({ status: 'out_of_area', locationScope: 'out_of_state' }),
      new Map(),
      null,
    );
    expect(view.outOfArea).toBe(true);
    expect(view.dueDate).toBeNull();
  });
});

describe('the decision block (FEAT-007)', () => {
  it('names the signatory and the date and keeps the reason in full', () => {
    const longReason = 'A reason long enough to prove nothing is truncated. '.repeat(30);
    const view = buildDetailView(
      MESSAGES,
      'en-NG',
      { ...record({ status: 'decided' }), decision: decision({ reason: longReason }) },
      new Map(),
      null,
    );
    expect(view.decision?.reason).toBe(longReason);
    expect(view.decision?.signatory).toContain('A. Balogun');
    expect(view.decision?.title).toBe(COPY.decision.commit);
  });

  it('names the authority on a refer and says the campaign cannot act', () => {
    const view = decisionView(
      COPY,
      'en-NG',
      decision({ type: 'refer', authority: 'Oyo State Ministry of Works' }),
    );
    expect(view.title).toContain('Oyo State Ministry of Works');
    expect(view.note).toContain('cannot act');
  });

  it('marks a superseded decision beneath the live one', () => {
    const earlier = decision({ id: 'dec_earlier', version: 1, type: 'decline' });
    const view = buildDetailView(
      MESSAGES,
      'en-NG',
      {
        ...record({ status: 'decided' }),
        decision: decision({ version: 2, supersedesDecisionId: 'dec_earlier' }),
        supersededDecisions: [earlier],
      },
      new Map(),
      null,
    );
    expect(view.superseded).toHaveLength(1);
    expect(view.superseded[0]?.title).toBe(COPY.decision.decline);
  });
});

describe('the commitment row (screens/07-submission-detail.md)', () => {
  it('resolves the owner, the cost band and the target date', () => {
    const view = buildDetailView(
      MESSAGES,
      'en-NG',
      {
        ...record({ status: 'decided' }),
        decision: decision(),
        commitment: {
          id: 'com_01',
          owner: 'Director, Water Resources',
          costBand: '5m_to_20m',
          targetDate: '2027-03-31',
          status: 'committed',
          withdrawnByAuthor: false,
          pillar: 'infrastructure',
          updatedAt: '2026-11-25T12:00:00Z',
        },
      },
      new Map(),
      null,
    );
    expect(view.commitment?.owner).toContain('Director, Water Resources');
    expect(view.commitment?.costBand).toContain(MESSAGES.submit.costBand.options['5m_to_20m']);
    expect(view.commitment?.target).toContain('2027');
    expect(view.commitment?.statusWord).toBe(COPY.commitment.statuses.committed);
    expect(view.commitment?.flag).toBeNull();
  });

  it('flags a commitment whose author withdrew the submission', () => {
    const view = buildDetailView(
      MESSAGES,
      'en-NG',
      {
        ...record({ status: 'withdrawn' }),
        commitment: {
          id: 'com_01',
          owner: 'Director, Water Resources',
          costBand: '5m_to_20m',
          targetDate: '2027-03-31',
          status: 'committed',
          withdrawnByAuthor: true,
          pillar: 'infrastructure',
          updatedAt: '2026-11-25T12:00:00Z',
        },
      },
      new Map(),
      null,
    );
    expect(view.commitment?.flag).toBe(COPY.commitment.withdrawnFlag);
  });
});

describe('the backing summary (FEAT-005)', () => {
  it('states the count, the ward spread and the Checked share', () => {
    const view = backingView(
      COPY,
      'en-NG',
      BACKING,
      new Map([
        ['wrd_01', 'Ward IV, Agbowo'],
        ['wrd_02', 'Ward II, Bodija'],
      ]),
    );
    expect(view.countLine).toBe('55 members back this.');
    expect(view.wardLine).toBe('They come from 2 wards.');
    expect(view.checkedLine).toBe('22 of 55 are Checked (40%).');
    expect(view.spread.map((row) => row.line)).toEqual([
      'Ward IV, Agbowo: 31',
      'Ward II, Bodija: 24',
    ]);
    expect(view.underReview).toBe(false);
  });

  it('uses the singular form for one backer', () => {
    const view = backingView(
      COPY,
      'en-NG',
      {
        backingCount: 1,
        checkedBackingCount: 0,
        countState: 'published',
        wardSpread: [{ wardId: 'wrd_01', count: 1 }],
      },
      new Map([['wrd_01', 'Ward IV, Agbowo']]),
    );
    expect(view.countLine).toBe('One member backs this.');
    expect(view.wardLine).toBe('They come from one ward.');
    expect(view.checkedLine).toBe(COPY.backing.checkedNone);
  });

  it('states an empty count instead of zero figures', () => {
    const view = backingView(
      COPY,
      'en-NG',
      { backingCount: 0, checkedBackingCount: 0, countState: 'published', wardSpread: [] },
      new Map(),
    );
    expect(view.countLine).toBe(COPY.backing.countNone);
    expect(view.wardLine).toBeNull();
    expect(view.checkedLine).toBeNull();
  });

  it('holds a count the concentration rule flags', () => {
    const view = backingView(COPY, 'en-NG', { ...BACKING, countState: 'under_review' }, new Map());
    expect(view.underReview).toBe(true);
  });
});

describe('the discussion (screens/07-submission-detail.md)', () => {
  it('states no comments yet and a locked thread', () => {
    const view = discussionView(
      COPY,
      'en-NG',
      { ...record(), discussion: { locked: true, comments: [], nextCursor: null } },
      null,
    );
    expect(view.empty).toBe(true);
    expect(view.locked).toBe(true);
    expect(view.moreHref).toBeNull();
    expect(view.relationFailed).toBe(false);
  });

  it('renders a comment with its author and date', () => {
    const view = discussionView(
      COPY,
      'en-NG',
      {
        ...record(),
        discussion: {
          locked: false,
          comments: [
            {
              id: 'cmt_01',
              body: 'The same is true on our street.',
              authorDisplayName: 'Bola T.',
              status: 'published',
              createdAt: '2026-11-19T08:00:00Z',
            },
          ],
          nextCursor: 'cur_01J9Z',
        },
      },
      '/s/ODP-004821?c=cur_01J9Z',
    );
    expect(view.comments[0]?.body).toContain('our street');
    expect(view.comments[0]?.byline).toContain('Bola T.');
    expect(view.comments[0]?.state).toBe('published');
    expect(view.comments[0]?.note).toBeNull();
    expect(view.moreHref).toBe('/s/ODP-004821?c=cur_01J9Z');
  });

  it('marks a restored comment with the removed-and-restored note', () => {
    const view = discussionView(
      COPY,
      'en-NG',
      {
        ...record(),
        discussion: {
          locked: false,
          comments: [
            {
              id: 'cmt_restored',
              body: 'The tender was never advertised.',
              authorDisplayName: 'Bola T.',
              status: 'restored',
              createdAt: '2026-11-19T08:00:00Z',
            },
          ],
          nextCursor: null,
        },
      },
      null,
    );
    expect(view.comments[0]?.state).toBe('restored');
    expect(view.comments[0]?.note).toBe(COPY.discussion.notes.restored);
  });

  it('offers withdrawal only on the viewer’s own published comment', () => {
    const relation = { own: new Set(['cmt_01']), hidden: [] };
    const view = discussionView(
      COPY,
      'en-NG',
      {
        ...record(),
        discussion: {
          locked: false,
          comments: [
            {
              id: 'cmt_01',
              body: 'The same is true on our street.',
              authorDisplayName: 'Bola T.',
              status: 'published',
              createdAt: '2026-11-19T08:00:00Z',
            },
          ],
          nextCursor: null,
        },
      },
      null,
      relation,
    );
    expect(view.comments[0]?.own).toBe(true);
    expect(view.comments[0]?.withdrawable).toBe(true);
    expect(view.comments[0]?.appealable).toBe(false);
  });

  it('merges the author’s removed, held and withdrawn comments by their instant', () => {
    const view = discussionView(
      COPY,
      'en-NG',
      {
        ...record(),
        discussion: {
          locked: false,
          comments: [
            {
              id: 'cmt_public',
              body: 'A public comment.',
              authorDisplayName: 'Bola T.',
              status: 'published',
              createdAt: '2026-11-20T08:00:00Z',
            },
          ],
          nextCursor: null,
        },
      },
      null,
      {
        own: new Set(['cmt_public']),
        hidden: [
          {
            id: 'cmt_removed',
            body: 'A removed comment.',
            createdAt: '2026-11-19T08:00:00Z',
            status: 'removed',
            removal: { code: 'R-02', text: 'No named allegations.', reason: 'Names a person.' },
          },
          {
            id: 'cmt_held',
            body: 'A held comment.',
            createdAt: '2026-11-21T08:00:00Z',
            status: 'held_for_legal',
            removal: null,
          },
          {
            id: 'cmt_withdrawn',
            body: 'A withdrawn comment.',
            createdAt: '2026-11-18T08:00:00Z',
            status: 'withdrawn',
            removal: null,
          },
        ],
      },
    );

    expect(view.comments.map((comment) => comment.state)).toEqual([
      'held',
      'published',
      'removed',
      'withdrawn',
    ]);
    const removed = view.comments.find((comment) => comment.id === 'cmt_removed');
    expect(removed?.appealable).toBe(true);
    expect(removed?.removal?.code).toBe('R-02');
    expect(view.comments.find((comment) => comment.id === 'cmt_held')?.note).toBe(
      COPY.discussion.notes.held,
    );
    expect(view.comments.find((comment) => comment.id === 'cmt_withdrawn')?.note).toBe(
      COPY.discussion.notes.withdrawn,
    );
  });

  it('says the viewer’s own state could not be read rather than pretending it is empty', () => {
    const view = discussionView(COPY, 'en-NG', record(), null, null);
    expect(view.relationFailed).toBe(true);
    expect(view.empty).toBe(true);
  });
});
