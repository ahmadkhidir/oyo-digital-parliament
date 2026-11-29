/**
 * The Submission Form's short-lived server-side echo (`C-001`, `C-012`, `C-016`).
 *
 * A refusal or the Similar Submission sheet must return the resident's own words to the form without
 * putting them in the URL. The echo is written under a random opaque key, lives for half an hour and
 * is read back only by the member whose session wrote it. The key is 32 random bytes, never derived
 * from a name, a number, a member identifier or the text itself, so nothing about the person or the
 * submission is in the address bar.
 *
 * The cache holds text the resident typed; the cache key does not. This is the same trade the
 * correction echo on My Record makes, and the value expires with the visit rather than living on.
 */
import type { Platform } from '@odp/platform';
import type { SubmissionStatus } from '@odp/domain';
import { randomBytes } from 'node:crypto';
import type { SubmissionFields } from './fields';

/** The echo lives as long as a slow visit, then disappears (`NFR` data lifecycle). */
const ECHO_TTL_SECONDS = 30 * 60;
/** One namespace for both the refusal echo and the suggestion sheet. */
const ECHO_PREFIX = 'odp:submit:echo:';

/** One existing submission offered by the Similar Submission sheet (`C-016`). */
export interface SuggestedCandidate {
  readonly submissionId: string;
  readonly reference: string;
  readonly body: string;
  readonly backingCount: number;
  readonly similarityScore: number;
  readonly rank: number;
  /** `null` when the record read could not answer; the sheet then states no status. */
  readonly status: SubmissionStatus | null;
}

/** What one echo holds. `candidates` is present only when the sheet is open. */
export interface SubmissionEcho {
  /** The member the echo belongs to; another session cannot read it. */
  readonly memberId: string;
  readonly fields: SubmissionFields;
  readonly fieldErrors: Readonly<Record<string, string>>;
  readonly candidates: readonly SuggestedCandidate[] | null;
}

/** A fresh opaque key. The value is random and carries no person's data. */
export function newEchoKey(): string {
  return randomBytes(32).toString('hex');
}

/** Writes one echo for the requesting member. */
export async function saveEcho(
  cache: Platform['cache'],
  key: string,
  echo: SubmissionEcho,
): Promise<void> {
  await cache.set(`${ECHO_PREFIX}${key}`, JSON.stringify(echo), ECHO_TTL_SECONDS);
}

/**
 * Reads one echo, or `null` when it is gone, malformed or belongs to another member.
 *
 * @param memberId - The session's member; a mismatch is treated exactly like an expired echo.
 */
export async function readEcho(
  cache: Platform['cache'],
  key: string,
  memberId: string,
): Promise<SubmissionEcho | null> {
  let raw: string | null;
  try {
    raw = await cache.get(`${ECHO_PREFIX}${key}`);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (record['memberId'] !== memberId) return null;
    const fields = record['fields'];
    if (typeof fields !== 'object' || fields === null) return null;
    const fieldErrors = record['fieldErrors'];
    const candidates = record['candidates'];
    return {
      memberId,
      fields: fields as SubmissionFields,
      fieldErrors:
        typeof fieldErrors === 'object' && fieldErrors !== null
          ? (fieldErrors as Readonly<Record<string, string>>)
          : {},
      candidates: Array.isArray(candidates) ? (candidates as SuggestedCandidate[]) : null,
    };
  } catch {
    return null;
  }
}

/** Removes an echo once its action has consumed it. */
export async function clearEcho(cache: Platform['cache'], key: string): Promise<void> {
  try {
    await cache.delete(`${ECHO_PREFIX}${key}`);
  } catch {
    // A cache that will not delete leaves an entry that expires on its own; the write stands.
  }
}
