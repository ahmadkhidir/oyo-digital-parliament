/**
 * Resolving the staff session for a console page, action or route handler (`C-092`, `NFR-026`).
 *
 * `readStaffSession` answers four things the shell must tell apart: a satisfied session, a challenge
 * that still owes its second factor, a signed-out caller, and a store that could not answer. The
 * screens declare a state for each, so this module keeps them distinct rather than flattening them
 * into one redirect.
 *
 * `NFR-026` and `user-flow.md` Authentication Gate settle the rule this module also enforces: a
 * browser holds one session kind, so a staff credential presented beside a live member session is
 * ignored. {@link readStaffAccess} therefore answers signed out for it — the record renders the
 * member's own view and the console admits nobody — and {@link presentedStaffCaller} hands the
 * member door the staff caller its use cases refuse (`STAFF_SESSION_PRESENT`).
 */
import {
  STAFF_SESSION_ABSOLUTE_SECONDS,
  readSession,
  readStaffSession,
  type IdentityCaller,
  type IdentityPorts,
  type SessionCookie,
  type StaffSessionState,
} from '@odp/domain';
import type { LaunchLocale } from '../../messages';
import { newCorrelationId } from '../logging';
import { presentedMemberSessionToken } from '../session/session-cookies';
import { getStaffAdminDependencies } from './deps';
import { presentedStaffSessionToken } from './cookies';

/** The staff projection `C-092` returns. */
export type StaffSessionStaff = StaffSessionState['staff'];

/** A satisfied session: the only shape an admin screen may render. */
export interface ReadyStaffAccess {
  readonly kind: 'ready';
  readonly staff: StaffSessionStaff;
  readonly session: NonNullable<StaffSessionState['session']>;
  readonly token: string;
  /** The password step's instant, which the eight-hour absolute timeout runs from. */
  readonly startedAt: string;
  readonly cookie?: SessionCookie;
}

/** A password step that still owes its second factor. */
export interface ChallengeStaffAccess {
  readonly kind: 'challenge';
  readonly staff: StaffSessionStaff;
  readonly session: NonNullable<StaffSessionState['session']>;
  readonly token: string;
  /** The password step's instant, which the eight-hour absolute timeout runs from. */
  readonly startedAt: string;
  readonly cookie?: SessionCookie;
}

/** No live staff session. */
export interface SignedOutStaffAccess {
  readonly kind: 'signed_out';
  readonly cookie?: SessionCookie;
}

/** The session store did not answer. */
export interface DegradedStaffAccess {
  readonly kind: 'degraded';
  readonly cause: string;
}

/** Every answer the shell renders. */
export type StaffAccess =
  ReadyStaffAccess | ChallengeStaffAccess | SignedOutStaffAccess | DegradedStaffAccess;

/**
 * Whether the request also presents a live member session (`C-007`, `NFR-026`).
 *
 * Only a presented member token is resolved, and only its live answer counts: a store that cannot
 * answer, or a token that names no live session, leaves the staff credential on its own terms rather
 * than dropping a session that may still stand.
 *
 * @param identity - The identity bundle the console already holds.
 */
async function presentedMemberSessionIsLive(identity: IdentityPorts): Promise<boolean> {
  const token = await presentedMemberSessionToken();
  if (token === null) return false;
  try {
    const read = await readSession(identity, { memberSessionToken: token });
    return read.ok && read.signedIn;
  } catch {
    return false;
  }
}

/** Reads the presented staff cookie and resolves it through the domain's session read. */
export async function readStaffAccess(): Promise<StaffAccess> {
  const dependencies = await getStaffAdminDependencies();
  const token = await presentedStaffSessionToken();

  // `NFR-026`, `user-flow.md` Authentication Gate: one session kind per browser. A staff credential
  // left in a browser that holds a live member session is ignored, so the record renders the
  // member's own view and no staff control is composed from it. The credential is not cleared —
  // the staff session is still live, and the staff sign-out ends it once the member has signed out.
  if (token !== null && (await presentedMemberSessionIsLive(dependencies.identity))) {
    return { kind: 'signed_out' };
  }

  const result = await readStaffSession(dependencies.identity, {
    ...(token === null ? {} : { staffSessionToken: token }),
  });

  if (!result.ok) {
    return { kind: 'degraded', cause: result.cause };
  }
  if (!result.signedIn || result.session === null) {
    return {
      kind: 'signed_out',
      ...(result.cookie === undefined ? {} : { cookie: result.cookie }),
    };
  }

  const access = {
    staff: result.staff,
    session: result.session,
    ...(result.cookie === undefined ? {} : { cookie: result.cookie }),
  };
  if (token === null) return { kind: 'signed_out' };

  // `C-092` anchors the eight-hour absolute window to the password step, and the session record is
  // the only place that instant lives; the projection above prints only the two ends. A store that
  // cannot answer the second read leaves the computed fallback in `staffCaller`.
  let startedAt: string | null = null;
  try {
    const session = await dependencies.identity.staffSessions.read(token);
    startedAt = session?.startedAt ?? null;
  } catch {
    startedAt = null;
  }
  const anchor =
    startedAt ??
    new Date(Date.parse(result.session.absoluteExpiresAt) - STAFF_SESSION_ABSOLUTE_SECONDS * 1000)
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z');

  if (result.staff.secondFactorSatisfied && result.staff.secondFactorEnrolled) {
    return { kind: 'ready', token, startedAt: anchor, ...access };
  }
  return { kind: 'challenge', token, startedAt: anchor, ...access };
}

/**
 * Builds the domain caller for one staff access.
 *
 * The password step's instant is the eight-hour absolute window counted back from its end, which is
 * exactly how the session adapter recorded it. Admin operations read only the identifier, role and
 * factor facts, but the shape stays complete so a later verification cannot be handed a hole.
 */
export function staffCaller(
  access: ReadyStaffAccess | ChallengeStaffAccess,
  locale: LaunchLocale,
  correlationId: string = newCorrelationId(),
): IdentityCaller {
  return {
    kind: 'staff',
    staffId: access.staff.id,
    role: access.staff.role,
    external: access.staff.external,
    authorisedWardIds: access.staff.authorisedWardIds,
    secondFactorSatisfied: access.staff.secondFactorSatisfied,
    secondFactorEnrolled: access.staff.secondFactorEnrolled,
    sessionId: access.token,
    sessionStartedAt: access.startedAt,
    sessionExpiresAt: access.session.expiresAt,
    locale,
    correlationId,
  };
}

/**
 * The live staff session this browser presents, or `null` (`NFR-026`).
 *
 * Two access kinds are live: a satisfied session and a challenge that still owes its second factor.
 * The password step already opened a session, so the member door must refuse for both. A browser
 * presenting no staff cookie never reaches the session store, and a store that cannot answer is not
 * a live session — the member door then answers on its own terms rather than failing the read.
 */
export async function liveStaffAccess(): Promise<ReadyStaffAccess | ChallengeStaffAccess | null> {
  if ((await presentedStaffSessionToken()) === null) return null;
  try {
    const access = await readStaffAccess();
    return access.kind === 'ready' || access.kind === 'challenge' ? access : null;
  } catch {
    return null;
  }
}

/** Whether a live staff session is presented in this browser (`NFR-026`). */
export async function staffSessionIsLive(): Promise<boolean> {
  return (await liveStaffAccess()) !== null;
}

/**
 * The caller the member door hands its use cases when a staff session is live (`NFR-026`).
 *
 * `C-005`, `C-006` and `C-002` to `C-004` refuse a staff caller with `STAFF_SESSION_PRESENT` before
 * they write anything, so the refusal is the domain's rule and the transport only has to say which
 * session this browser actually holds. `null` means no live staff session: the caller is public.
 */
export async function presentedStaffCaller(
  locale: LaunchLocale,
  correlationId?: string,
): Promise<IdentityCaller | null> {
  const access = await liveStaffAccess();
  if (access === null) return null;
  return staffCaller(access, locale, correlationId);
}
