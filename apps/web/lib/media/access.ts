/**
 * Who is asking for one attachment (`C-094`, `C-007`, `C-070`).
 *
 * The session is resolved once at the route boundary and never inferred from whether a control was
 * rendered. A member is the author of their own draft; a ward organiser reaches an assisted-intake
 * draft in a ward they hold; a legal reviewer may read a held case's media. Every other state is
 * answered in the `C-001` vocabulary, and a session store that cannot answer is degraded rather
 * than a signed-out verdict.
 *
 * @module media/access
 */
import type { AttachmentCaller, StaffRole } from '@odp/domain';
import {
  readMemberRouteSession,
  readStaffRouteSession,
} from '../../app/api/commitments/_lib/route-envelope';

/** The caller a media route acts for, or the state that stops it. */
export type MediaCallerState =
  | { readonly kind: 'caller'; readonly caller: AttachmentCaller }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'degraded' };

/** The roles that may write a draft's attachment (`C-094`). */
const DRAFT_WRITERS: ReadonlySet<StaffRole> = new Set(['ward_organiser']);

/**
 * Resolves the caller for one media read.
 *
 * A public reader is a caller, because a visible submission's media is public. A member or staff
 * session is carried through with its identifier and role, and the domain decides what it may read.
 */
export async function resolveMediaCaller(): Promise<MediaCallerState> {
  const session = await readMemberRouteSession();
  if (session.kind === 'degraded') return { kind: 'degraded' };
  if (session.kind === 'signed-out') return { kind: 'caller', caller: { kind: 'public' } };
  if (session.kind === 'member') {
    return {
      kind: 'caller',
      caller: { kind: 'member', memberId: session.member.id },
    };
  }
  const staff = await readStaffRouteSession();
  if (staff.kind === 'degraded') return { kind: 'degraded' };
  if (staff.kind !== 'ready') return { kind: 'caller', caller: { kind: 'public' } };
  return {
    kind: 'caller',
    caller: { kind: 'staff', staffId: staff.staffId, role: staff.role },
  };
}

/** Resolves the caller for one draft write, refusing a role that may not hold a draft. */
export async function resolveDraftWriter(): Promise<MediaCallerState> {
  const session = await readMemberRouteSession();
  if (session.kind === 'degraded') return { kind: 'degraded' };
  if (session.kind === 'signed-out') return { kind: 'signed-out' };
  if (session.kind === 'member') {
    return {
      kind: 'caller',
      caller: { kind: 'member', memberId: session.member.id },
    };
  }
  const staff = await readStaffRouteSession();
  if (staff.kind === 'degraded') return { kind: 'degraded' };
  if (staff.kind !== 'ready') return { kind: 'signed-out' };
  if (!DRAFT_WRITERS.has(staff.role)) return { kind: 'forbidden' };
  return {
    kind: 'caller',
    caller: { kind: 'staff', staffId: staff.staffId, role: staff.role },
  };
}
