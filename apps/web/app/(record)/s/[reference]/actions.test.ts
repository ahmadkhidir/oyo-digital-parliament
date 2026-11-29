/**
 * The Submission Detail actions' boundary checks (`C-001`, `C-015`, `C-017`, `C-018`).
 *
 * Each case drives a real server action and reads the answer it produces: a refusal envelope for a
 * malformed correlation identifier, the record home for a reference the contract does not admit,
 * and the sign-in door for a visitor with no session. The domain calls sit behind the runtime seam
 * and are not reached by any of these paths, which is the point of each case.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionFailureEnvelope } from '../../../../lib/http/rate-limit';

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

const holder = vi.hoisted(() => ({
  headers: new Headers(),
  session: null as unknown,
}));

vi.mock('next/headers', () => ({
  headers: async () => holder.headers,
  cookies: async () => ({ set: () => {} }),
}));

vi.mock('../../../../lib/session/session-cookies', () => ({
  presentedMemberSessionToken: async () => 'opaque-token',
}));

vi.mock('./_lib/runtime', () => ({
  getDetailRuntime: async () => ({ database: {}, platform: {} }),
  resolveDetailSession: async () => holder.session,
}));

vi.mock('../../submit/_lib/runtime', () => ({
  buildBackingPorts: () => ({}),
  buildSubmissionPorts: () => ({}),
}));

vi.mock('../../me/_lib/runtime', () => ({
  getMyRecordRuntime: async () => ({ ports: {} }),
}));

import { backSubmissionAction, withdrawBackingAction, withdrawSubmissionAction } from './actions';

const REFERENCE = 'ODP-004821';
const KEY = '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c';

/** A form with the two fields every write control posts. */
function formWith(overrides: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.set('reference', REFERENCE);
  form.set('idempotencyKey', KEY);
  for (const [name, value] of Object.entries(overrides)) form.set(name, value);
  return form;
}

/** Runs the action and captures the redirect it answers with. */
async function capture(
  action: (formData: FormData) => Promise<void | ActionFailureEnvelope>,
  formData: FormData,
): Promise<Redirected> {
  try {
    await action(formData);
  } catch (error) {
    if (error instanceof Redirected) return error;
    throw error;
  }
  throw new Error('the action did not redirect');
}

describe('the write actions’ boundary checks', () => {
  beforeEach(() => {
    holder.headers = new Headers();
    holder.session = {
      kind: 'member',
      token: 'opaque-token',
      member: {
        id: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
        displayName: 'Seun A.',
        identityState: 'registered',
        wardStatus: 'resolved',
        wardId: 'wrd_01',
        locale: 'en-NG',
      },
    };
  });

  it('sends a reference outside the contract to the record home', async () => {
    for (const action of [backSubmissionAction, withdrawBackingAction, withdrawSubmissionAction]) {
      const redirect = await capture(action, formWith({ reference: 'ODP-12' }));
      expect(redirect.url).toBe('/');
    }
  });

  it('opens the sign-in door with the record to return to', async () => {
    holder.session = { kind: 'signed-out' };
    for (const action of [backSubmissionAction, withdrawBackingAction, withdrawSubmissionAction]) {
      const redirect = await capture(action, formWith());
      expect(redirect.url).toBe(`/sign-in?returnTo=${encodeURIComponent(`/s/${REFERENCE}`)}`);
    }
  });

  it('refuses a malformed correlation identifier before any write', async () => {
    holder.headers = new Headers({ 'x-correlation-id': 'not-a-correlation' });
    const answer = await backSubmissionAction(formWith());
    expect(answer).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'CORRELATION_ID_INVALID',
        fields: { 'X-Correlation-Id': 'PATTERN_MISMATCH' },
      },
    });
  });
});
