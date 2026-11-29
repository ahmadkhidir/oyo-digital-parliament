/**
 * The record screens' language write (`screens.md` Footer; `C-039`, `C-033`).
 *
 * The shared Footer's switch is a plain form, so it works with scripting disabled. One implementation
 * serves the Record Home, the Commitment Register and the Public Ledger: on a visit without a member
 * session the choice is held for the session, and on a member's visit it is written to the account
 * through the `C-033` correction, exactly as `/contact`, `/me` and `/submit` do.
 *
 * The switch returns the reader to the page they were reading. A form post carries the address it
 * came from in the `Referer` header; the path is reduced to one of the record's own routes before it
 * is used, so a header that names another host — or a path this deployment does not render — falls
 * back to the record home rather than becoming an open redirect.
 */
import { correctMyDetails, type CorrectMyDetailsResult } from '@odp/domain';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  actionRefusal,
  readActionRequest,
  type ActionFailureEnvelope,
} from '../../../../lib/http/rate-limit';
import { LOCALE_COOKIE, readLocaleValue } from '../../../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../../../lib/session/session-cookies';
import { getMyRecordRuntime, resolveMyRecordSession } from '../../me/_lib/runtime';

/**
 * The record routes a language switch may return to.
 *
 * The list is the application's own public record; anything else falls back to the home, so a forged
 * `Referer` cannot turn this action into a redirect to another site.
 */
const RETURN_PATHS: readonly string[] = [
  '/',
  '/commitments',
  '/declined',
  '/submit',
  '/me',
  '/contact',
  '/privacy',
];

/** The path a language switch returns to, from the address the form was posted from. */
export function returnPathFrom(referer: string | null): string {
  if (referer === null) return '/';
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return '/';
  }
  return RETURN_PATHS.includes(url.pathname) ? url.pathname : '/';
}

/** Writes the session-scoped choice the entry screens and this one follow (`C-039`). */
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
 * Saves the caller's language and returns to the page the switch was posted from.
 *
 * @param formData - The `locale` field the footer's switch posts.
 */
export async function changeRecordLocale(formData: FormData): Promise<void>;
export async function changeRecordLocale(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const returnPath = returnPathFrom((await headers()).get('referer'));
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const locale = readLocaleValue(String(formData.get('locale') ?? ''));
  if (locale === null) redirect(returnPath);

  const token = await presentedMemberSessionToken();
  const session = await resolveMyRecordSession(token);

  // No member session (or a session the store could not answer for): the choice is a preference for
  // this visit, not an account write.
  if (session.kind !== 'member') {
    await rememberLocale(locale);
    redirect(returnPath);
  }

  const { ports } = await getMyRecordRuntime();
  const member = await ports.members.get(session.member.id).catch(() => null);
  if (member === null) {
    await rememberLocale(locale);
    redirect(returnPath);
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
  redirect(returnPath);
}
