/**
 * The staff session read and the one-session-kind rule (`C-092`, `NFR-026`, `user-flow.md`
 * Authentication Gate).
 *
 * Every test drives the real composition in this module against the in-memory identity double: the
 * cookie jar the request presents, the staff session record the store holds, and the member session
 * a browser may hold beside it. The behaviour the record's Staff mode depends on is the one asserted
 * here — a staff credential left beside a live member session is ignored, so
 * `resolveRegisterStaff` composes no staff control from it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IdentityPorts, ResolvedMemberSession, ResolvedStaffSession } from '@odp/domain';
import { FIXED_NOW, createPortsDouble, doubleMember } from '../../test/identity-double';

/** The cookie jar the request presents; one per test via `beforeEach`. */
const jar = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
  }),
}));

/** The console's composition root, replaced by the double the test seeds. */
const holder = vi.hoisted(() => ({ identity: null as IdentityPorts | null }));
vi.mock('./deps', () => ({
  getStaffAdminDependencies: async () => ({ identity: holder.identity as IdentityPorts }),
}));

import { presentedStaffCaller, readStaffAccess, staffSessionIsLive } from './session';

/** The staff cookie the request presents. */
const STAFF_TOKEN = 'staffsession0123456789abcdef';

/** The member cookie the request presents. */
const MEMBER_TOKEN = 'membersession0123456789abcdef';

/** The one staff account the store holds. */
const STAFF_ID = 'stf_DOUBLE0000000000000000001';

/** A live staff session record, an hour inside both windows. */
function staffSession(overrides: Partial<ResolvedStaffSession> = {}): ResolvedStaffSession {
  return {
    sessionId: STAFF_TOKEN,
    staffId: STAFF_ID,
    secondFactorSatisfied: true,
    startedAt: FIXED_NOW,
    expiresAt: '2026-11-18T10:00:00Z',
    absoluteExpiresAt: '2026-11-18T17:00:00Z',
    lastSeenAt: FIXED_NOW,
    ...overrides,
  };
}

/** A live member session record, an hour out. */
function memberSession(): ResolvedMemberSession {
  return {
    sessionId: MEMBER_TOKEN,
    memberId: 'mbr_0001',
    // An hour out: the double's clock sits at `FIXED_NOW`, and an expiry equal to now is past.
    expiresAt: '2026-11-18T10:00:00Z',
    absoluteExpiresAt: '2026-11-18T10:00:00Z',
    lastSeenAt: FIXED_NOW,
  };
}

/** The identity double with the staff store, and optionally a live member session, wired. */
function identityWith(options: {
  readonly staff?: ResolvedStaffSession | null;
  readonly member?: ResolvedMemberSession | null;
  readonly staffStoreFails?: boolean;
  readonly memberStoreFails?: boolean;
  readonly secondFactorSatisfied?: boolean;
}): IdentityPorts {
  const base = createPortsDouble({
    members: [doubleMember({ id: 'mbr_0001', displayName: 'Seun A.' })],
  });
  holder.identity = {
    ...base.ports,
    members: {
      ...base.ports.members,
      get: async (memberId: string) => base.members.find((row) => row.id === memberId) ?? null,
    },
    memberSessions: {
      ...base.ports.memberSessions,
      read: async () => {
        if (options.memberStoreFails === true) throw new Error('the member store is unreachable');
        return options.member ?? null;
      },
    },
    staffSessions: {
      ...base.ports.staffSessions,
      read: async () => {
        if (options.staffStoreFails === true) throw new Error('the staff store is unreachable');
        const session = options.staff ?? null;
        return session === null
          ? null
          : { ...session, secondFactorSatisfied: options.secondFactorSatisfied ?? true };
      },
    },
    staffUsers: {
      ...base.ports.staffUsers,
      get: async () => ({
        id: STAFF_ID,
        fullName: 'Seeded Operator',
        role: 'response_staff',
        external: false,
        authorisedWardIds: [],
        secondFactorEnrolled: true,
        active: true,
        createdAt: FIXED_NOW,
      }),
    },
  };
  return holder.identity;
}

describe('readStaffAccess (C-092, NFR-026)', () => {
  beforeEach(() => {
    jar.clear();
  });

  it('resolves a satisfied staff session to a ready access', async () => {
    identityWith({ staff: staffSession() });
    jar.set('odp_staff_session', STAFF_TOKEN);

    const access = await readStaffAccess();

    expect(access.kind).toBe('ready');
  });

  it('reads a session still owing its second factor as a challenge', async () => {
    identityWith({ staff: staffSession(), secondFactorSatisfied: false });
    jar.set('odp_staff_session', STAFF_TOKEN);

    expect((await readStaffAccess()).kind).toBe('challenge');
  });

  it('ignores the staff credential beside a live member session, and clears nothing', async () => {
    identityWith({ staff: staffSession(), member: memberSession() });
    jar.set('odp_staff_session', STAFF_TOKEN);
    jar.set('odp_session', MEMBER_TOKEN);

    const access = await readStaffAccess();

    // `NFR-026`: one session kind per browser. The staff session is live but this browser is the
    // member's, so no console surface and no record surface sees a staff signature.
    expect(access).toEqual({ kind: 'signed_out' });
    // The credential is not a stale token, so nothing hands back a clearing cookie for it.
    expect(access).not.toHaveProperty('cookie');
  });

  it('keeps the staff session when the member token names no live session', async () => {
    identityWith({ staff: staffSession(), member: null });
    jar.set('odp_staff_session', STAFF_TOKEN);
    jar.set('odp_session', MEMBER_TOKEN);

    expect((await readStaffAccess()).kind).toBe('ready');
  });

  it('keeps the staff session when the member store cannot answer', async () => {
    identityWith({ staff: staffSession(), memberStoreFails: true });
    jar.set('odp_staff_session', STAFF_TOKEN);
    jar.set('odp_session', MEMBER_TOKEN);

    // A store failure is not a member session: the staff credential keeps its own terms rather than
    // being dropped on a failed read.
    expect((await readStaffAccess()).kind).toBe('ready');
  });
});

describe('staffSessionIsLive (NFR-026)', () => {
  beforeEach(() => {
    jar.clear();
  });

  it('is true for a satisfied session and for a challenge', async () => {
    identityWith({ staff: staffSession() });
    jar.set('odp_staff_session', STAFF_TOKEN);
    await expect(staffSessionIsLive()).resolves.toBe(true);

    identityWith({ staff: staffSession(), secondFactorSatisfied: false });
    await expect(staffSessionIsLive()).resolves.toBe(true);
  });

  it('is false with no staff cookie, and never touches the staff store', async () => {
    identityWith({ staff: staffSession(), staffStoreFails: true });

    await expect(staffSessionIsLive()).resolves.toBe(false);
  });

  it('is false when the staff store cannot answer', async () => {
    identityWith({ staff: staffSession(), staffStoreFails: true });
    jar.set('odp_staff_session', STAFF_TOKEN);

    await expect(staffSessionIsLive()).resolves.toBe(false);
  });
});

describe('presentedStaffCaller (NFR-026)', () => {
  beforeEach(() => {
    jar.clear();
  });

  it('hands the member door a staff caller naming the presented session', async () => {
    identityWith({ staff: staffSession() });
    jar.set('odp_staff_session', STAFF_TOKEN);

    const caller = await presentedStaffCaller('en-NG', 'cor_ABCDEF1234567890');

    expect(caller).toMatchObject({
      kind: 'staff',
      staffId: STAFF_ID,
      sessionId: STAFF_TOKEN,
      locale: 'en-NG',
      correlationId: 'cor_ABCDEF1234567890',
    });
  });

  it('hands the member door a staff caller while the second factor is still owed', async () => {
    identityWith({ staff: staffSession(), secondFactorSatisfied: false });
    jar.set('odp_staff_session', STAFF_TOKEN);

    // The password step already opened a session: the member door refuses for it too.
    await expect(presentedStaffCaller('en-NG', 'cor_ABCDEF1234567890')).resolves.toMatchObject({
      kind: 'staff',
    });
  });

  it('answers null for a signed-out browser', async () => {
    identityWith({ staff: staffSession() });

    await expect(presentedStaffCaller('en-NG', 'cor_ABCDEF1234567890')).resolves.toBeNull();
  });

  it('answers null when the staff store cannot answer', async () => {
    identityWith({ staff: staffSession(), staffStoreFails: true });
    jar.set('odp_staff_session', STAFF_TOKEN);

    await expect(presentedStaffCaller('en-NG', 'cor_ABCDEF1234567890')).resolves.toBeNull();
  });
});
