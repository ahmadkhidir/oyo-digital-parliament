'use server';

/**
 * The Submission Detail's server actions (`C-015`, `C-017`, `C-018`,
 * `screens/07-submission-detail.md`).
 *
 * Every control is a plain form post, so the screen works with scripting disabled. Each action
 * re-reads the session at the boundary, re-validates the reference, and executes the domain use
 * case inside one transaction, with the idempotency key the form rendered. The answer is a redirect:
 * a success returns its outcome token, and a refusal returns the token the page words plus the wait
 * or the review date the contract carried.
 *
 * Three writes live here because their contracts name this screen: withdrawal of the submission
 * (`C-015`), backing (`C-017`) and withdrawal of a backing (`C-018`). `C-018` also defines a route
 * handler at `DELETE /api/submissions/{reference}/backing`; that handler is not part of this task's
 * owned paths and is reported to the coordinator, while this action carries the same authority and
 * failure codes so the screen itself is complete.
 *
 * The footer's language switch is the fourth action. The shared Footer component posts only the
 * locale, so the return address is the validated referrer: anything that is not a submission record
 * returns to the record home rather than becoming an open redirect.
 */
import { randomUUID } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  backSubmission as backSubmissionUseCase,
  correctMyDetails,
  isSubmissionReference,
  withdrawBacking as withdrawBackingUseCase,
  withdrawSubmission as withdrawSubmissionUseCase,
  type BackingFailure,
  type CorrectMyDetailsResult,
  type SubmissionCaller,
  type SubmissionFailure,
} from '@odp/domain';
import { withTransaction, type TransactionScope } from '@odp/db';
import {
  actionRefusal,
  readActionRequest,
  type ActionFailureEnvelope,
} from '../../../../lib/http/rate-limit';
import { LOCALE_COOKIE, readLocaleValue } from '../../../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../../../lib/session/session-cookies';
import { getMyRecordRuntime } from '../../me/_lib/runtime';
import { buildBackingPorts, buildSubmissionPorts } from '../../submit/_lib/runtime';
import { backErrorToken, unbackErrorToken, withdrawErrorToken } from './_lib/outcome';
import { getDetailRuntime, resolveDetailSession } from './_lib/runtime';

/** The record screen, and the sign-in door a signed-out visitor is sent through. */
const SIGN_IN_PATH = '/sign-in';

/** One `ODP-######` address, which is also the only return address the locale write accepts. */
const RECORD_PATH = /^\/s\/(ODP-[0-9]{6})$/;

/** A `C-001` UUIDv4 idempotency key. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Carries a use case's refusal out of the transaction so the database rolls the partial write back. */
class Refused<T> {
  readonly failure: T;

  constructor(failure: T) {
    this.failure = failure;
  }
}

/**
 * Runs one use case inside a transaction.
 *
 * The use cases return a `C-001` refusal rather than throwing, so the wrapper carries the refusal
 * out as a sentinel: that aborts the transaction, and the refusal is returned unchanged.
 */
async function inTransaction<T extends { readonly ok: boolean }>(
  runtime: Awaited<ReturnType<typeof getDetailRuntime>>,
  work: (scope: TransactionScope) => Promise<T>,
): Promise<T> {
  try {
    return await withTransaction(async (scope) => {
      const result = await work(scope);
      if (!result.ok) throw new Refused(result);
      return result;
    }, runtime.database.db);
  } catch (error) {
    if (error instanceof Refused) return error.failure as T;
    throw error;
  }
}

/** One form value, trimmed; an absent value is the empty string. */
function fieldValue(formData: FormData, name: string): string {
  const raw = formData.get(name);
  return typeof raw === 'string' ? raw.trim() : '';
}

/** The idempotency key the form rendered, or a fresh one for a crafted post (`C-001`). */
function idempotencyKeyOf(formData: FormData): string {
  const posted = fieldValue(formData, 'idempotencyKey');
  return UUID_V4.test(posted) ? posted : randomUUID();
}

/** The record's address. */
function recordPath(reference: string): string {
  return `/s/${reference}`;
}

/** The sign-in door, carrying the place to return to (`screens/07` Edge Cases). */
function signInPath(reference: string): string {
  return `${SIGN_IN_PATH}?returnTo=${encodeURIComponent(recordPath(reference))}`;
}

/** The `C-001` wait a refusal carried, rounded up, or `null`. */
function waitSecondsOf(failure: BackingFailure | SubmissionFailure): number | null {
  const seconds = failure.meta?.retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) ? Math.ceil(seconds) : null;
}

/** The member the action acts for, or the refusal that stops it. */
type ActionMember =
  | {
      readonly kind: 'member';
      readonly id: string;
      readonly token: string;
      readonly locale: 'en-NG' | 'yo-NG';
    }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'degraded' };

/** Resolves the session the action writes under. */
async function requireMember(): Promise<ActionMember> {
  const session = await resolveDetailSession(await presentedMemberSessionToken());
  if (session.kind === 'signed-out') return { kind: 'signed-out' };
  if (session.kind === 'degraded') return { kind: 'degraded' };
  return {
    kind: 'member',
    id: session.member.id,
    token: session.token,
    locale: session.member.locale,
  };
}

/**
 * `C-015`: withdraw the author's submission.
 *
 * @param formData - The reference and the render's idempotency key.
 */
export async function withdrawSubmissionAction(formData: FormData): Promise<void>;
export async function withdrawSubmissionAction(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const reference = fieldValue(formData, 'reference');
  if (!isSubmissionReference(reference)) redirect('/');

  const member = await requireMember();
  if (member.kind === 'signed-out') redirect(signInPath(reference));
  if (member.kind === 'degraded') redirect(`${recordPath(reference)}?e=session`);

  const runtime = await getDetailRuntime();
  const correlationId = request.correlation.correlationId;
  const caller: SubmissionCaller = {
    kind: 'member',
    memberId: member.id,
    ...(correlationId === undefined ? {} : { correlationId }),
  };
  const result = await inTransaction(runtime, (scope) =>
    withdrawSubmissionUseCase(
      caller,
      buildSubmissionPorts(scope, runtime.platform, member.id, member.locale, correlationId),
      { reference, idempotencyKey: idempotencyKeyOf(formData) },
    ),
  );

  if (!result.ok) {
    const token = withdrawErrorToken(result);
    const reviewDate = result.meta?.reviewDate;
    const params = new URLSearchParams({ e: token });
    if (token === 'withdraw_hold' && reviewDate !== undefined) params.set('r', reviewDate);
    redirect(`${recordPath(reference)}?${params.toString()}`);
  }

  redirect(`${recordPath(reference)}?st=submission_withdrawn`);
}

/**
 * `C-017`: record one backing against the submission.
 *
 * @param formData - The reference and the render's idempotency key.
 */
export async function backSubmissionAction(formData: FormData): Promise<void>;
export async function backSubmissionAction(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const reference = fieldValue(formData, 'reference');
  if (!isSubmissionReference(reference)) redirect('/');

  const member = await requireMember();
  if (member.kind === 'signed-out') redirect(signInPath(reference));
  if (member.kind === 'degraded') redirect(`${recordPath(reference)}?e=session`);

  const runtime = await getDetailRuntime();
  const correlationId = request.correlation.correlationId;
  const caller: SubmissionCaller = {
    kind: 'member',
    memberId: member.id,
    ...(correlationId === undefined ? {} : { correlationId }),
  };
  const result = await inTransaction(runtime, (scope) =>
    backSubmissionUseCase(
      caller,
      buildBackingPorts(scope, runtime.platform, member.id, member.locale, correlationId),
      { reference, idempotencyKey: idempotencyKeyOf(formData) },
    ),
  );

  if (!result.ok) {
    const token = backErrorToken(result);
    const wait = token === 'back_limited' ? waitSecondsOf(result) : null;
    const params = new URLSearchParams({ e: token });
    if (wait !== null) params.set('d', String(wait));
    redirect(`${recordPath(reference)}?${params.toString()}`);
  }

  redirect(`${recordPath(reference)}?st=backed`);
}

/**
 * `C-018`: withdraw the caller's own backing.
 *
 * @param formData - The reference and the render's idempotency key.
 */
export async function withdrawBackingAction(formData: FormData): Promise<void>;
export async function withdrawBackingAction(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const reference = fieldValue(formData, 'reference');
  if (!isSubmissionReference(reference)) redirect('/');

  const member = await requireMember();
  if (member.kind === 'signed-out') redirect(signInPath(reference));
  if (member.kind === 'degraded') redirect(`${recordPath(reference)}?e=session`);

  const runtime = await getDetailRuntime();
  const correlationId = request.correlation.correlationId;
  const caller: SubmissionCaller = {
    kind: 'member',
    memberId: member.id,
    ...(correlationId === undefined ? {} : { correlationId }),
  };
  const result = await inTransaction(runtime, (scope) =>
    withdrawBackingUseCase(
      caller,
      buildBackingPorts(scope, runtime.platform, member.id, member.locale, correlationId),
      { reference, idempotencyKey: idempotencyKeyOf(formData) },
    ),
  );

  if (!result.ok) {
    redirect(`${recordPath(reference)}?e=${unbackErrorToken(result)}`);
  }

  redirect(`${recordPath(reference)}?st=backing_withdrawn`);
}

/** Writes the locale cookie so the record follows the choice (`C-001` Locale). */
async function rememberLocale(locale: string): Promise<void> {
  const value = readLocaleValue(locale);
  if (value === null) return;
  const store = await cookies();
  store.set(LOCALE_COOKIE, value, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: true,
  });
}

/**
 * The footer's return address: the record that posted the switch, or the record home.
 *
 * The shared Footer posts only the locale, so the referrer is the one place the address can come
 * from. It is matched against the record pattern rather than followed, so a crafted referrer can
 * never turn the switch into an open redirect.
 */
async function returnAddress(): Promise<string> {
  const referer = (await headers()).get('referer');
  if (referer === null) return '/';
  try {
    const path = new URL(referer).pathname;
    const match = RECORD_PATH.exec(path);
    return match?.[1] === undefined ? '/' : recordPath(match[1]);
  } catch {
    return '/';
  }
}

/**
 * The Footer's language switch on this screen (`C-033`, `C-039`).
 *
 * A visitor without a session gets the choice held for the visit; a member's account is written
 * through `C-033` with the two names the record already holds, because the correction rewrites all
 * three locale fields together.
 *
 * @param formData - The `locale` field the footer's switch posts.
 */
export async function changeDetailLocaleAction(formData: FormData): Promise<void>;
export async function changeDetailLocaleAction(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const locale = readLocaleValue(String(formData.get('locale') ?? ''));
  const returnTo = await returnAddress();
  if (locale === null) redirect(returnTo);

  const session = await resolveDetailSession(await presentedMemberSessionToken());
  if (session.kind !== 'member') {
    await rememberLocale(locale);
    redirect(returnTo);
  }

  const { ports } = await getMyRecordRuntime();
  const member = await ports.members.get(session.member.id).catch(() => null);
  if (member === null) {
    await rememberLocale(locale);
    redirect(returnTo);
  }

  const result: CorrectMyDetailsResult = await correctMyDetails(
    {
      kind: 'member',
      memberId: session.member.id,
      sessionId: session.token,
      correlationId: request.correlation.correlationId,
    },
    ports,
    { displayName: member.displayName, fullName: member.fullName, locale },
  );

  if (result.ok) await rememberLocale(result.member.locale);
  redirect(returnTo);
}
