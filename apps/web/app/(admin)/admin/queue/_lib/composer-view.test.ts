/**
 * The Decision Composer's view states (`screens/16-decision-composer.md`, `C-041`, `C-043`, `C-044`).
 *
 * A first answer starts empty, a revision starts from what is live, the caller's own draft is restored
 * with its content, and the three states that stop the composer each name themselves.
 */
import { describe, expect, it } from 'vitest';
import { catalogues } from '../../../../../messages';
import type { Commitment, Decision, DecisionDraft, Submission } from '@odp/domain';
import {
  buildComposerView,
  composerBlockedState,
  initialFormValues,
} from './composer-view';

const messages = catalogues['en-NG'];
const copy = messages.staff.composer;
const queueCopy = messages.staff.queue;
const locale = 'en-NG' as const;

const submission: Submission = {
  id: 'sub_01',
  reference: 'ODP-004821',
  authorId: 'mbr_01',
  wardId: 'wrd_01',
  wardStatus: 'resolved',
  type: 'proposal',
  body: 'The borehole on Oke Are has been dry since March.',
  pillar: 'infrastructure',
  locationText: 'Oke Are, Ibadan North',
  locationScope: 'in_state',
  costBand: '5m_to_20m',
  responsibleAuthority: 'Ibadan North Local Government',
  status: 'awaiting_decision',
  containsNamedEntity: false,
  source: 'web',
  submittedAt: '2026-11-18T09:40:00Z',
};

const decision: Decision = {
  id: 'dec_01',
  submissionId: 'sub_01',
  version: 1,
  type: 'commit',
  reason: 'The borehole is on the 2027 water programme.',
  signatoryId: 'stf_02',
  publishedAt: '2026-11-20T10:00:00Z',
};

const commitment: Commitment = {
  id: 'com_01',
  decisionId: 'dec_01',
  submissionId: 'sub_01',
  wardId: 'wrd_01',
  owner: 'Director, Water Resources, Ibadan North',
  costBand: '5m_to_20m',
  targetDate: '2027-06-30',
  status: 'committed',
  withdrawnByAuthor: false,
  pillar: 'infrastructure',
  updatedAt: '2026-11-20T10:00:00Z',
};

const draft: DecisionDraft = {
  id: 'ddr_01',
  submissionId: 'sub_01',
  staffId: 'stf_01',
  type: 'decline',
  reason: 'The appropriation is not in this year’s budget.',
  reservedUntil: '2026-11-26T10:00:00Z',
  createdAt: '2026-11-25T10:00:00Z',
  updatedAt: '2026-11-25T10:00:00Z',
};

describe('buildComposerView', () => {
  it('starts a first answer with the submission’s pillar and no owner', () => {
    const view = buildComposerView({
      copy,
      queueCopy,
      locale,
      submission,
      wardName: 'Ward IV, Agbowo',
      backingCount: 55,
      checkedBackingCount: 22,
      decision: null,
      commitment: null,
      holder: null,
      draft: null,
      viewerStaffId: 'stf_01',
      idempotencyKey: 'key-1',
    });

    expect(view.existing).toBeNull();
    expect(view.reservation).toBeNull();
    expect(view.initialValues).toMatchObject({
      type: 'commit',
      reason: '',
      owner: '',
      pillar: 'infrastructure',
      idempotencyKey: 'key-1',
    });
    expect(view.submission.backingText).toBe('55 backings, 22 checked');
    expect(view.submission.wardName).toBe('Ward IV, Agbowo');
  });

  it('prefills a revision from the live decision and its commitment', () => {
    const view = buildComposerView({
      copy,
      queueCopy,
      locale,
      submission,
      wardName: 'Ward IV, Agbowo',
      backingCount: 0,
      checkedBackingCount: 0,
      decision,
      commitment,
      holder: null,
      draft: null,
      viewerStaffId: 'stf_01',
      idempotencyKey: 'key-1',
    });

    expect(view.existing).toMatchObject({
      version: 1,
      typeLabel: 'Commit',
      owner: 'Director, Water Resources, Ibadan North',
      targetDate: '30 Jun 2027',
      pillarLabel: 'Infrastructure',
    });
    expect(view.initialValues).toMatchObject({
      type: 'commit',
      reason: 'The borehole is on the 2027 water programme.',
      owner: 'Director, Water Resources, Ibadan North',
      targetDate: '2027-06-30',
    });
  });

  it('restores the caller’s own draft content and reservation', () => {
    const view = buildComposerView({
      copy,
      queueCopy,
      locale,
      submission,
      wardName: null,
      backingCount: 0,
      checkedBackingCount: 0,
      decision: null,
      commitment: null,
      holder: {
        draftId: 'ddr_01',
        staffId: 'stf_01',
        staffDisplayName: 'A. Adeyemi',
        reservedUntil: '2026-11-26T10:00:00Z',
      },
      draft,
      viewerStaffId: 'stf_01',
      idempotencyKey: 'key-1',
    });

    expect(view.reservation?.heldByAnother).toBe(false);
    expect(view.initialValues.type).toBe('decline');
    expect(view.initialValues.reason).toBe('The appropriation is not in this year’s budget.');
  });

  it("marks a colleague's reservation without exposing the draft content", () => {
    const view = buildComposerView({
      copy,
      queueCopy,
      locale,
      submission,
      wardName: null,
      backingCount: 0,
      checkedBackingCount: 0,
      decision: null,
      commitment: null,
      holder: {
        draftId: 'ddr_02',
        staffId: 'stf_02',
        staffDisplayName: 'A. Balogun',
        reservedUntil: '2026-11-26T10:00:00Z',
      },
      draft: null,
      viewerStaffId: 'stf_01',
      idempotencyKey: 'key-1',
    });

    expect(view.reservation).toMatchObject({
      heldByAnother: true,
      holderName: 'A. Balogun',
    });
  });

  it('never invents a value for an empty optional field', () => {
    const values = initialFormValues({
      submission,
      decision: null,
      commitment: null,
      draft: null,
      idempotencyKey: 'key-1',
    });
    expect(values.owner).toBe('');
    expect(values.costBand).toBe('');
    expect(values.targetDate).toBe('');
    expect(values.authority).toBe('');
  });
});

describe('composerBlockedState', () => {
  it('stops the form on a withheld, withdrawn or out-of-area submission', () => {
    expect(composerBlockedState('withheld')).toBe('withheld');
    expect(composerBlockedState('withdrawn')).toBe('withdrawn');
    expect(composerBlockedState('out_of_area')).toBe('out_of_area');
    expect(composerBlockedState('awaiting_decision')).toBeNull();
    expect(composerBlockedState('decided')).toBeNull();
  });
});
