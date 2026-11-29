/**
 * The private draft's browser handle (`C-012`, `C-013`, `screens/06-submission-form.md`).
 *
 * A resident who saves a draft and comes back must find it again, and the identifier is the only
 * thing that has to travel. It lives in an HttpOnly, Secure, SameSite=Lax cookie rather than the URL,
 * so a draft cannot be resumed from a shared link and no part of its text appears in an address bar.
 * The cookie is cleared when the draft is published or discarded, and a draft the store no longer
 * holds is treated exactly like an expired one.
 */
import { cookies } from 'next/headers';
import { DRAFT_RETENTION_DAYS } from '@odp/domain';
import { isDraftIdentifier } from './fields';

/** The one cookie the form reads and writes. */
export const DRAFT_COOKIE = 'odp_submission_draft';

/** The draft identifier the request presented, or `null`. */
export async function readDraftCookie(): Promise<string | null> {
  const store = await cookies();
  const raw = store.get(DRAFT_COOKIE)?.value ?? '';
  return isDraftIdentifier(raw) ? raw : null;
}

/** Records the draft this browser may resume for the next thirty days. */
export async function rememberDraft(draftId: string): Promise<void> {
  if (!isDraftIdentifier(draftId)) return;
  const store = await cookies();
  store.set(DRAFT_COOKIE, draftId, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: true,
    maxAge: DRAFT_RETENTION_DAYS * 24 * 60 * 60,
  });
}

/** Drops the handle once the draft no longer exists. */
export async function forgetDraft(): Promise<void> {
  const store = await cookies();
  store.set(DRAFT_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: true,
    maxAge: 0,
  });
}
