/**
 * The Submission Form's publish action (`C-014`, `C-016`, `C-079`, `EVT-011`).
 *
 * `release.md` keeps the similar-submission flag off until `NFR-050` passes and ships the exact-match
 * fallback on. The action must therefore run the deterministic matcher whatever the flag says and
 * still offer the sheet; the flag may only decide whether a model capability ranks the same set.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The redirect the action answers with; Next throws it out of the action. */
class Redirected extends Error {
  readonly url: string;

  constructor(url: string) {
    super(url);
    this.url = url;
  }
}

vi.mock('next/navigation', () => ({
  redirect: (url: string): never => {
    throw new Redirected(url);
  },
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => undefined,
  }),
  headers: async () => new Headers(),
}));

vi.mock('../../../lib/session/session-cookies', () => ({
  presentedMemberSessionToken: async () => 'opaque-token',
}));

const mocks = vi.hoisted(() => ({
  findSimilar: vi.fn(),
  validate: vi.fn(),
  publish: vi.fn(),
  saveEcho: vi.fn(),
  emitFormEvent: vi.fn(),
  findByReference: vi.fn(),
  flagRead: vi.fn(),
}));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return {
    ...actual,
    findSimilarSubmissions: mocks.findSimilar,
    validatePublication: mocks.validate,
    publishSubmission: mocks.publish,
  };
});

vi.mock('@odp/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/db')>();
  return {
    ...actual,
    createSubmissionRepository: () => ({ findByReference: mocks.findByReference }),
  };
});

vi.mock('./_lib/runtime', () => ({
  getSubmissionRuntime: async () => ({
    database: { db: {} },
    platform: { cache: { get: async () => null, set: async () => undefined } },
  }),
  getMyRecordRuntime: async () => ({}),
  resolveSubmitSession: async () => ({
    kind: 'member',
    token: 'opaque-token',
    member: { id: 'mbr_MEMBER1', locale: 'en-NG' },
  }),
  buildSubmissionPorts: () => ({}),
  emitFormEvent: mocks.emitFormEvent,
  similarityBand: () => 'very_close',
  // A regression that puts the fallback back behind the flag fails here rather than passing quietly.
  similarSuggestionsEnabled: mocks.flagRead,
}));

const fields = {
  type: 'proposal',
  body: 'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.',
  pillar: 'infrastructure',
  locationText: 'Agbowo market, behind the express',
  locationScope: 'in_state' as const,
  costBand: '5m_to_20m',
  responsibleAuthority: 'Ibadan North Local Government',
  containsNamedEntity: false,
  draftId: null,
};

vi.mock('./_lib/fields', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_lib/fields')>();
  return {
    ...actual,
    readSubmissionForm: () => ({
      fields,
      idempotencyKey: 'idem-key',
      confirmOutOfArea: false,
      continuedFromSuggestion: false,
      echoKey: null,
    }),
  };
});

vi.mock('./_lib/state-store', () => ({
  newEchoKey: () => 'echo-key',
  saveEcho: mocks.saveEcho,
  clearEcho: vi.fn(),
}));

vi.mock('./_lib/draft-cookie', () => ({
  forgetDraft: vi.fn(),
  rememberDraft: vi.fn(),
}));

import { publishSubmission } from './actions.ts';

describe('publishSubmission similar-submission fallback', () => {
  beforeEach(() => {
    mocks.findSimilar.mockReset();
    mocks.validate.mockReset();
    mocks.publish.mockReset();
    mocks.saveEcho.mockReset();
    mocks.emitFormEvent.mockReset();
    mocks.findByReference.mockReset();
    mocks.flagRead.mockReset();

    mocks.validate.mockResolvedValue(null);
    mocks.findSimilar.mockResolvedValue({
      ok: true,
      candidates: [
        {
          submissionId: 'sub_EXISTING1',
          reference: 'ODP-004821',
          body: 'The borehole at Agbowo market has been dry since January.',
          backingCount: 3,
          similarityScore: 0.92,
          rank: 1,
        },
      ],
    });
    mocks.findByReference.mockResolvedValue({ status: 'awaiting_decision' });
    mocks.saveEcho.mockResolvedValue(undefined);
    mocks.flagRead.mockRejectedValue(
      new Error('the suggestion flag must not decide whether the deterministic matcher runs'),
    );
  });

  it('runs the deterministic matcher and offers the sheet without reading the flag', async () => {
    const error = await publishSubmission(new FormData()).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(Redirected);
    if (error instanceof Redirected) expect(error.url).toContain('/submit?s=');
    expect(mocks.flagRead).not.toHaveBeenCalled();
    expect(mocks.findSimilar).toHaveBeenCalledTimes(1);
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.emitFormEvent).toHaveBeenCalledWith(
      expect.anything(),
      'mbr_MEMBER1',
      'en-NG',
      expect.stringMatching(/^req_/),
      expect.objectContaining({ name: 'similar_submission_shown' }),
    );
  });
});
