/**
 * The Submission Form's boundary readers (`C-012`, `C-014`, `screens/06-submission-form.md`).
 *
 * The browser can rewrite any value it posts, so these tests prove the reader's two rules: an issue
 * never carries a proposal's cost band or authority, and a value the schema does not name never
 * reaches a use case as if it did.
 */
import { describe, expect, it } from 'vitest';
import {
  draftInput,
  fieldsFromDraft,
  isOpaqueKey,
  publicationInput,
  readSubmissionForm,
  readSubmissionFields,
  readSuggestionBackingForm,
} from './fields';

const UUID = '6f1d6a5e-6a2b-4c9a-9a70-5f1e2b3c4d5e';

function form(entries: Readonly<Record<string, string>>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
}

const PROPOSAL = {
  type: 'proposal',
  body: 'The borehole at Agbowo market has been dry since March.',
  pillar: 'infrastructure',
  locationText: 'Agbowo market',
  costBand: '5m_to_20m',
  responsibleAuthority: 'Ibadan North Local Government',
} as const;

describe('readSubmissionFields (C-012, C-014)', () => {
  it('reads an issue with no cost band or authority, even when a proposal left them in the DOM', () => {
    const fields = readSubmissionFields(
      form({ ...PROPOSAL, type: 'issue', costBand: 'over_500m' }),
    );
    expect(fields.type).toBe('issue');
    expect(fields.costBand).toBe('');
    expect(fields.responsibleAuthority).toBe('');
    expect(fields.locationScope).toBe('in_state');
  });

  it('keeps a proposal cost band, authority and the out-of-area answer', () => {
    const fields = readSubmissionFields(
      form({ ...PROPOSAL, outOfArea: 'on', containsNamedEntity: 'on' }),
    );
    expect(fields.costBand).toBe('5m_to_20m');
    expect(fields.responsibleAuthority).toBe('Ibadan North Local Government');
    expect(fields.locationScope).toBe('out_of_state');
    expect(fields.containsNamedEntity).toBe(true);
  });

  it('drops a type, pillar and cost band the schema does not name', () => {
    const fields = readSubmissionFields(
      form({ ...PROPOSAL, type: 'manifesto', pillar: 'sport', costBand: 'free' }),
    );
    expect(fields.type).toBe('issue');
    expect(fields.pillar).toBe('');
    expect(fields.costBand).toBe('');
  });

  it('keeps only a draft identifier in the contract form', () => {
    expect(readSubmissionFields(form({ draftId: 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST' })).draftId).toBe(
      'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST',
    );
    expect(readSubmissionFields(form({ draftId: 'not a draft' })).draftId).toBeNull();
  });
});

describe('readSubmissionForm (C-001)', () => {
  it('reads a well-formed key and the sheet continuation', () => {
    const post = readSubmissionForm(
      form({
        idempotencyKey: UUID,
        echoKey: 'a'.repeat(64),
        similarChoice: 'continued',
      }),
    );
    expect(post.idempotencyKey).toBe(UUID);
    expect(post.echoKey).toBe('a'.repeat(64));
    expect(post.continuedFromSuggestion).toBe(true);
  });

  it('treats a non-UUID key and a malformed echo as absent', () => {
    const post = readSubmissionForm(form({ idempotencyKey: 'nope', echoKey: 'nope' }));
    expect(post.idempotencyKey).toBe('');
    expect(post.echoKey).toBeNull();
  });
});

describe('readSuggestionBackingForm (C-017)', () => {
  it('reads the candidate reference and a rank inside the declared set', () => {
    const post = readSuggestionBackingForm(
      form({ reference: 'ODP-004821', rank: '2', idempotencyKey: UUID, echoKey: 'b'.repeat(64) }),
    );
    expect(post.reference).toBe('ODP-004821');
    expect(post.rank).toBe(2);
    expect(post.echoKey).toBe('b'.repeat(64));
  });

  it('falls back to the top candidate when the rank is outside 1 to 3', () => {
    expect(readSuggestionBackingForm(form({ rank: '9' })).rank).toBe(1);
  });
});

describe('the domain inputs', () => {
  it('leaves an unchosen pillar and cost band out of a partial draft input', () => {
    const input = draftInput(readSubmissionFields(form({ type: 'issue' })), '');
    expect(input).toMatchObject({
      type: 'issue',
      body: '',
      containsNamedEntity: false,
    });
    expect('pillar' in input).toBe(false);
    expect('costBand' in input).toBe(false);
    expect('idempotencyKey' in input).toBe(false);
  });

  it('treats the empty string a select posts as an absent choice', () => {
    const input = draftInput(
      readSubmissionFields(form({ ...PROPOSAL, pillar: '', costBand: '' })),
      '',
    );
    expect('pillar' in input).toBe(false);
    expect('costBand' in input).toBe(false);
  });

  it('carries a chosen pillar and cost band into the draft input', () => {
    const input = draftInput(readSubmissionFields(form(PROPOSAL)), UUID);
    expect(input).toMatchObject({
      type: 'proposal',
      pillar: 'infrastructure',
      costBand: '5m_to_20m',
      idempotencyKey: UUID,
    });
  });

  it('builds a proposal publication with its cost band and authority only', () => {
    const proposal = publicationInput(readSubmissionFields(form(PROPOSAL)), {
      idempotencyKey: UUID,
      similarSubmissionChoice: 'continued',
    });
    expect(proposal.costBand).toBe('5m_to_20m');
    expect(proposal.responsibleAuthority).toBe('Ibadan North Local Government');
    expect(proposal.similarSubmissionChoice).toBe('continued');
  });

  it('builds an issue publication with no cost band or authority', () => {
    const issue = publicationInput(readSubmissionFields(form({ ...PROPOSAL, type: 'issue' })), {
      idempotencyKey: UUID,
    });
    expect('costBand' in issue).toBe(false);
    expect('responsibleAuthority' in issue).toBe(false);
  });
});

describe('fieldsFromDraft', () => {
  it('restores the draft as the resident left it', () => {
    const fields = fieldsFromDraft({
      id: 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST',
      authorId: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
      wardStatus: 'resolved',
      type: 'proposal',
      body: 'A short draft',
      pillar: 'health',
      locationText: 'Agbowo',
      locationScope: 'out_of_state',
      costBand: 'under_5m',
      responsibleAuthority: 'Ibadan North',
      containsNamedEntity: true,
      status: 'draft',
      createdAt: '2026-11-18T09:30:00Z',
      updatedAt: '2026-11-18T09:30:00Z',
      expiresAt: '2026-12-18T09:30:00Z',
    });
    expect(fields).toMatchObject({
      type: 'proposal',
      locationScope: 'out_of_state',
      containsNamedEntity: true,
      draftId: 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST',
    });
  });
});

describe('the key forms', () => {
  it('accepts only 32 random bytes in hex as an echo key', () => {
    expect(isOpaqueKey('c'.repeat(64))).toBe(true);
    expect(isOpaqueKey('c'.repeat(63))).toBe(false);
    expect(isOpaqueKey('G'.repeat(64))).toBe(false);
  });
});
