/**
 * Resident identity at assisted intake (`FEAT-001`, `C-058`, `C-095`, `screens/14-assisted-intake.md`).
 *
 * A returned number attaches to the existing account; no second account is ever created. A new number
 * creates a Registered account in the organiser-attested state (`verificationMethod:"organiser_attestation"`,
 * the organiser in `attestedById`, `attestedAt` set) in the organiser's ward. Nothing here emits a
 * name or a number to analytics or a log.
 */
import type { MemberRecord, MemberPort } from '@odp/domain';
import { readDisplayName, readFullName, readLocale, readTelephone, toIsoSeconds } from '@odp/domain';
import type { IntakeResident } from './types';
import { notFound, serviceDegraded } from './failure';

/** Reads + validates the resident fields `C-058`/`C-095` require. */
export function readResident(
  raw: unknown,
): { readonly ok: true; readonly value: IntakeResident } | { readonly ok: false; readonly fields: Readonly<Record<string, string>> } {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, fields: { resident: 'REQUIRED' } };
  }
  const r = raw as Record<string, unknown>;
  const fields: Record<string, string> = {};

  const fullName = readFullName(r['fullName']);
  if (!fullName.ok) fields[`resident.${fullName.field}`] = fullName.reason;

  // A resident who gives no number cannot be recorded (`FEAT-004`, `C-058` TELEPHONE_NUMBER_REQUIRED).
  const telephone = readTelephone(r['telephoneNumber']);
  if (!telephone.ok) fields[`resident.${telephone.field}`] = telephone.reason;

  const displayName = readDisplayName(r['displayName'], { required: true });
  if (!displayName.ok) fields[`resident.${displayName.field}`] = displayName.reason;

  const locale = readLocale(r['locale']);
  if (!locale.ok) fields[`resident.${locale.field}`] = locale.reason;

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (!fullName.ok || !telephone.ok || !displayName.ok || !locale.ok) return { ok: false, fields };

  const memberIdRaw = r['memberId'];
  const memberId = typeof memberIdRaw === 'string' && memberIdRaw.length > 0 ? memberIdRaw : null;

  return {
    ok: true,
    value: {
      fullName: fullName.value,
      telephoneNumber: telephone.value,
      displayName: displayName.value,
      locale: locale.value,
      memberId,
    },
  };
}

/** The organiser-attested member creation facts. */
export interface AttestedBy {
  readonly staffId: string;
}

/** The resolved resident member + whether this call created it. */
export interface ResolvedMember {
  readonly member: MemberRecord;
  readonly created: boolean;
}

/**
 * Resolves the resident's account.
 *
 * `resident.memberId` names an existing account (`NOT_FOUND` when it does not); a returned number
 * attaches to the one account that holds it; otherwise a Registered organiser-attested account is
 * created in the organiser's ward.
 */
export async function resolveIntakeMember(
  members: MemberPort,
  identifiers: { next(prefix: string): string },
  clock: { now(): Date },
  resident: IntakeResident,
  wardId: string,
  attestedBy: AttestedBy,
): Promise<ResolvedMember | { readonly refused: 'NOT_FOUND' | 'SERVICE_DEGRADED' }> {
  // An explicit member id names an existing account; never a second one.
  if (resident.memberId !== null) {
    let existing: MemberRecord | null;
    try {
      existing = await members.get(resident.memberId);
    } catch {
      return { refused: 'SERVICE_DEGRADED' };
    }
    if (existing === null) return { refused: 'NOT_FOUND' };
    return { member: existing, created: false };
  }

  // A returned number attaches to the account that already holds it; no second account is created.
  let byNumber: readonly MemberRecord[];
  try {
    byNumber = await members.findByTelephone(resident.telephoneNumber);
  } catch {
    return { refused: 'SERVICE_DEGRADED' };
  }
  if (byNumber.length > 0 && byNumber[0] !== undefined) {
    return { member: byNumber[0], created: false };
  }

  // A new number creates one Registered account with organiser attestation (`C-058`, `C-095`).
  const now = toIsoSeconds(clock.now());
  const created: MemberRecord = {
    id: identifiers.next('mbr'),
    telephoneNumber: resident.telephoneNumber,
    fullName: resident.fullName,
    displayName: resident.displayName,
    // `schema.md` Member requires the 18-to-35 band; assisted intake does not collect age, so the
    // floor is recorded (see doc-gap note in the intake module). Nothing publishes this field.
    declaredAge: 18,
    wardId,
    wardStatus: 'resolved',
    identityState: 'registered',
    verificationMethod: 'organiser_attestation',
    attestedById: attestedBy.staffId,
    attestedAt: now,
    locale: resident.locale,
    createdAt: now,
  };
  try {
    await members.create(created);
  } catch {
    return { refused: 'SERVICE_DEGRADED' };
  }
  return { member: created, created: true };
}

/** Maps a resolve failure onto a `C-001` refusal. */
export function memberRefusal(kind: 'NOT_FOUND' | 'SERVICE_DEGRADED') {
  return kind === 'NOT_FOUND'
    ? notFound('MEMBER_NOT_FOUND', 'That account is no longer available.')
    : serviceDegraded('IDENTITY_STORE_UNAVAILABLE', 'The account store could not be read.');
}
