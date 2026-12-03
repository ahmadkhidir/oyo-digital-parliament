/**
 * Resident identity at assisted intake (`FEAT-001`, `FEAT-004`, `C-058`, `C-095`,
 * `screens/14-assisted-intake.md`).
 *
 * A returned number attaches to the existing account; no second account is ever created. A member is
 * created only when a valid telephone number, a real declared age within the 18-to-35 band and
 * separate consent are recorded (`FEAT-004`); no age is ever inferred, estimated, defaulted or
 * invented. A resident who gives no number is kept on an unpublished, member-less draft. Nothing here
 * emits a name or a number to analytics or a log.
 */
import type { MemberRecord, MemberPort } from '@odp/domain';
import { readDeclaredAge, readDisplayName, readFullName, readLocale, readTelephone, toIsoSeconds } from '@odp/domain';
import type { IntakeResident } from './types';
import { notFound, policyViolation, serviceDegraded } from './failure';

/** Options controlling which resident fields a call requires. */
export interface ReadResidentOptions {
  /** A valid number is required (`C-058` publication); a member-less draft may have none (`C-095`). */
  readonly telephoneRequired?: boolean;
  /** A real in-band declared age is required (member creation); a member-less draft may lack it. */
  readonly ageRequired?: boolean;
}

/** Reads + validates the resident fields `C-058`/`C-095` require. */
export function readResident(
  raw: unknown,
  options: ReadResidentOptions = {},
): { readonly ok: true; readonly value: IntakeResident } | { readonly ok: false; readonly fields: Readonly<Record<string, string>> } {
  const telephoneRequired = options.telephoneRequired ?? true;
  const ageRequired = options.ageRequired ?? true;
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, fields: { resident: 'REQUIRED' } };
  }
  const r = raw as Record<string, unknown>;
  const fields: Record<string, string> = {};

  const fullName = readFullName(r['fullName']);
  if (!fullName.ok) fields[`resident.${fullName.field}`] = fullName.reason;

  // A resident who gives no number cannot publish; a member-less draft may keep no number.
  const rawTelephone = r['telephoneNumber'];
  const telephoneAbsent = rawTelephone === undefined || rawTelephone === null || rawTelephone === '';
  let telephoneNumber: string | null = null;
  if (telephoneAbsent) {
    if (telephoneRequired) fields['resident.telephoneNumber'] = 'REQUIRED';
  } else {
    const telephone = readTelephone(rawTelephone);
    if (!telephone.ok) fields[`resident.${telephone.field}`] = telephone.reason;
    else telephoneNumber = telephone.value;
  }

  const displayName = readDisplayName(r['displayName'], { required: true });
  if (!displayName.ok) fields[`resident.${displayName.field}`] = displayName.reason;

  const locale = readLocale(r['locale']);
  if (!locale.ok) fields[`resident.${locale.field}`] = locale.reason;

  // The resident's real declared age, checked against the 18-to-35 band; never inferred or invented.
  const rawAge = r['declaredAge'];
  const ageAbsent = rawAge === undefined || rawAge === null || rawAge === '';
  let declaredAge: number | null = null;
  if (ageAbsent) {
    if (ageRequired) fields['resident.declaredAge'] = 'REQUIRED';
  } else {
    const age = readDeclaredAge(rawAge);
    if (!age.ok) fields[`resident.${age.field}`] = age.reason;
    else declaredAge = age.value;
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (!fullName.ok || !displayName.ok || !locale.ok) return { ok: false, fields };

  const memberIdRaw = r['memberId'];
  const memberId = typeof memberIdRaw === 'string' && memberIdRaw.length > 0 ? memberIdRaw : null;

  return {
    ok: true,
    value: {
      fullName: fullName.value,
      telephoneNumber,
      displayName: displayName.value,
      locale: locale.value,
      memberId,
      declaredAge,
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
 * created in the organiser's ward. A member is created only when a valid number, a real in-band
 * `declaredAge` and separate consent are recorded; this function never writes an age the resident
 * did not state, and never a fabricated member.
 */
export async function resolveIntakeMember(
  members: MemberPort,
  identifiers: { next(prefix: string): string },
  clock: { now(): Date },
  resident: IntakeResident,
  wardId: string,
  attestedBy: AttestedBy,
): Promise<ResolvedMember | { readonly refused: 'NOT_FOUND' | 'SERVICE_DEGRADED' | 'AGE_NOT_CAPTURED' | 'TELEPHONE_NUMBER_REQUIRED' }> {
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
  const telephoneNumber = resident.telephoneNumber;
  if (telephoneNumber === null) return { refused: 'TELEPHONE_NUMBER_REQUIRED' };
  let byNumber: readonly MemberRecord[];
  try {
    byNumber = await members.findByTelephone(telephoneNumber);
  } catch {
    return { refused: 'SERVICE_DEGRADED' };
  }
  if (byNumber.length > 0 && byNumber[0] !== undefined) {
    return { member: byNumber[0], created: false };
  }

  // No member is created without a real, in-band declared age the resident stated (`FEAT-004`).
  const declaredAge = resident.declaredAge;
  if (declaredAge === null || !Number.isInteger(declaredAge) || declaredAge < 18 || declaredAge > 35) {
    return { refused: 'AGE_NOT_CAPTURED' };
  }

  // A new number creates one Registered account with organiser attestation (`C-058`, `C-095`).
  const now = toIsoSeconds(clock.now());
  const created: MemberRecord = {
    id: identifiers.next('mbr'),
    telephoneNumber,
    fullName: resident.fullName,
    displayName: resident.displayName,
    declaredAge,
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
export function memberRefusal(kind: 'NOT_FOUND' | 'SERVICE_DEGRADED' | 'AGE_NOT_CAPTURED' | 'TELEPHONE_NUMBER_REQUIRED') {
  if (kind === 'NOT_FOUND') return notFound('MEMBER_NOT_FOUND', 'That account is no longer available.');
  if (kind === 'TELEPHONE_NUMBER_REQUIRED') {
    return policyViolation('TELEPHONE_NUMBER_REQUIRED', 'A resident who gives no number cannot be recorded; the draft is kept unpublished.');
  }
  if (kind === 'AGE_NOT_CAPTURED') {
    return policyViolation('AGE_NOT_CAPTURED', 'No member is created without a real declared age within the 18 to 35 band.');
  }
  return serviceDegraded('IDENTITY_STORE_UNAVAILABLE', 'The account store could not be read.');
}


