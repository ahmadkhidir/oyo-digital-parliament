/**
 * The discussion's short-lived server-side echo (`C-001`, `C-019`, `C-021`, `C-022`).
 *
 * A refused post must return the member's own words to the form without putting them in the URL.
 * The echo is written under a random opaque key, lives for half an hour and is read back only by the
 * member whose session wrote it. The key is 32 random bytes, never derived from a name, a number, a
 * member identifier or the text itself, so nothing about the person or the comment is in the
 * address bar.
 *
 * One echo serves the three forms on the screen: the reply, the report and the appeal. The `kind`
 * says which one opened it, so a returned page restores the right form and leaves the others alone.
 */
import { randomBytes } from 'node:crypto';
import type { Platform } from '@odp/platform';

/** The echo lives as long as a slow visit, then disappears (`NFR` data lifecycle). */
const ECHO_TTL_SECONDS = 30 * 60;
/** One namespace for every discussion form. */
const ECHO_PREFIX = 'odp:discussion:echo:';

/** The form an echo belongs to. */
export type EchoKind = 'comment' | 'report' | 'appeal';

/** What one echo holds: the text the member typed and the field a refusal named. */
export interface DiscourseEcho {
  /** The member the echo belongs to; another session cannot read it. */
  readonly memberId: string;
  readonly kind: EchoKind;
  readonly body: string;
  readonly containsNamedEntity: boolean;
  /** The comment a report or appeal concerns, when it concerns one. */
  readonly commentId: string | null;
  /** The `C-001` field reason a refusal named, or `null`. */
  readonly fieldError: string | null;
}

/** The echo a form asks the page to restore. */
export type EchoReading = Omit<DiscourseEcho, 'memberId'>;

/** A fresh opaque key. The value is random and carries no person's data. */
export function newEchoKey(): string {
  return randomBytes(32).toString('hex');
}

/** Writes one echo for the requesting member. */
export async function saveEcho(
  cache: Platform['cache'],
  echo: DiscourseEcho,
): Promise<string | null> {
  const key = newEchoKey();
  try {
    await cache.set(`${ECHO_PREFIX}${key}`, JSON.stringify(echo), ECHO_TTL_SECONDS);
    return key;
  } catch {
    // A cache that will not answer still lets the outcome be stated; only the values are lost.
    return null;
  }
}

/** Whether a query value is one of this module's own keys. */
export function isEchoKey(value: string | null): value is string {
  return value !== null && /^[0-9a-f]{64}$/.test(value);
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
): Promise<EchoReading | null> {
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
    const kind = record['kind'];
    if (kind !== 'comment' && kind !== 'report' && kind !== 'appeal') return null;
    if (typeof record['body'] !== 'string') return null;
    return {
      kind,
      body: record['body'],
      containsNamedEntity: record['containsNamedEntity'] === true,
      commentId: typeof record['commentId'] === 'string' ? record['commentId'] : null,
      fieldError: typeof record['fieldError'] === 'string' ? record['fieldError'] : null,
    };
  } catch {
    return null;
  }
}
