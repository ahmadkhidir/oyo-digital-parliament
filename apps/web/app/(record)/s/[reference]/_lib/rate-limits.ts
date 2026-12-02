/**
 * The publication, backing, comment and report caps (`C-001`, `C-014`, `C-017`, `C-019`, `C-022`,
 * `NFR-027`).
 *
 * `C-001` makes the per-account and per-ward caps operator configuration, except the values the
 * specification fixes. The seven buckets the submission, backing, comment and report use cases name
 * are declared once in `packages/platform`'s configuration schema, with their defaults and ranges,
 * so this module holds no cap literal of its own: it reads the operator's value from
 * `platform.config.rateLimit.caps` by the bucket name the use case consults.
 *
 * `C-019` raises `comment_publish` per account and `comment_publish_ward` per ward; `C-022` raises
 * `content_report` per account and names no ward cap. Each is read by its own name, so raising the
 * backing allowance can never move the comment allowance by accident.
 *
 * The window is the civil day the forms' "Too many ... today" wording promises, not the
 * `RATE_LIMIT_WINDOW_MINUTES` window the identity bucket counters use. `C-014` and `C-017` require a
 * per-account and a per-ward cap, and the screen states the time remaining plainly, so the cap is
 * counted over a day here; the platform's limiter owns the identity window and the counter key, this
 * module owns the daily window its own screens promise.
 *
 * The subject is digested before it becomes a key: a member identifier and a ward identifier are not
 * personal data in the catalogue's narrow sense, but neither is written to Redis in the clear, and no
 * submission or comment text can reach a key at all.
 *
 * The specification fixes three numbers that are deliberately absent from the configuration: the
 * assisted-intake allowance of forty submissions per ward per day (`FEAT-004`), the three wrong code
 * attempts before a cooldown (`C-003`), and the backing-concentration rule (`C-085`). None of them is
 * a bucket here, so an operator cannot raise or lower them.
 */
import { createHash } from 'node:crypto';

import type { DiscourseRateLimitPort, LegalRateLimitPort, SubmissionRateLimitPort } from '@odp/domain';
import type { Platform, PlatformConfig } from '@odp/platform';

/**
 * The submission and backing buckets this module may consume, checked against the schema's own cap
 * record at compile time.
 *
 * A name missing from `RATE_LIMIT_BUCKETS` is a type error here rather than an unbounded cap at run
 * time.
 */
const PUBLICATION_LIMIT_BUCKETS = [
  'submission_publish',
  'submission_publish_ward',
  'backing_create',
  'backing_create_ward',
] as const satisfies readonly (keyof PlatformConfig['rateLimit']['caps'])[];

/** One bucket with an operator-configured daily cap. */
type PublicationLimitBucket = (typeof PUBLICATION_LIMIT_BUCKETS)[number];

/**
 * The discourse and report buckets, one per cap `C-019` and `C-022` raise `RATE_LIMITED` for.
 *
 * Each is read by the name the use case consults, so this table names the buckets and nothing else:
 * the cap is the operator's, declared in the schema beside the submission and backing caps.
 */
const DISCOURSE_LIMIT_BUCKETS = [
  'comment_publish',
  'comment_publish_ward',
  'content_report',
] as const satisfies readonly (keyof PlatformConfig['rateLimit']['caps'])[];

/** One discourse or report bucket. */
type DiscourseLimitBucket = (typeof DISCOURSE_LIMIT_BUCKETS)[number];

/** The platform effects the caps need; a full `Platform` satisfies it. */
export type SubmissionLimitRuntime = Pick<Platform, 'cache' | 'clock' | 'config'>;

/** One civil day, as the screens' wording promises. */
const DAY_SECONDS = 24 * 60 * 60;

/** Twice the window, so a counter created inside its day outlives that day without a stale read. */
const COUNTER_TTL_SECONDS = DAY_SECONDS * 2;

/** Whether a use case's bucket is one whose cap this module applies. */
function isPublicationLimitBucket(bucket: string): bucket is PublicationLimitBucket {
  return (PUBLICATION_LIMIT_BUCKETS as readonly string[]).includes(bucket);
}

/** Whether a discourse or report use case's bucket is one this module applies. */
function isDiscourseLimitBucket(bucket: string): bucket is DiscourseLimitBucket {
  return (DISCOURSE_LIMIT_BUCKETS as readonly string[]).includes(bucket);
}

/**
 * The configured cap for one publication or backing bucket.
 *
 * A bucket this module does not own is refused rather than left unlimited, so a new call site cannot
 * inherit an invented cap (`C-001`).
 */
function configuredCap(runtime: SubmissionLimitRuntime, bucket: string): number {
  if (!isPublicationLimitBucket(bucket)) {
    throw new Error(`no submission or backing cap is configured for "${bucket}"`);
  }
  return runtime.config.rateLimit.caps[bucket];
}

/**
 * The configured cap for one discourse or report bucket.
 *
 * A bucket this module does not own is refused rather than left unlimited (`C-001`).
 */
function discourseCap(runtime: SubmissionLimitRuntime, bucket: string): number {
  if (!isDiscourseLimitBucket(bucket)) {
    throw new Error(`no discourse or report cap is configured for "${bucket}"`);
  }
  return runtime.config.rateLimit.caps[bucket];
}

/**
 * Consumes one daily allowance and answers whether the caller may proceed.
 *
 * The counter key is the bucket, a digest of the subject and the civil-day index: a new day is a
 * new key, and neither a member nor a ward identifier reaches Redis in the clear.
 */
async function consumeDaily(
  runtime: SubmissionLimitRuntime,
  namespace: string,
  bucket: string,
  subject: { readonly kind: string; readonly value: string },
  cap: number,
): Promise<{ readonly allowed: boolean; readonly retryAfterSeconds: number }> {
  const now = runtime.clock.now().getTime();
  const windowMs = DAY_SECONDS * 1000;
  const windowIndex = Math.floor(now / windowMs);
  const digest = createHash('sha256')
    .update(`${subject.kind}:${subject.value}`)
    .digest('hex')
    .slice(0, 32);
  const count = await runtime.cache.increment(
    `odp:${namespace}:${bucket}:${digest}:${windowIndex}`,
    COUNTER_TTL_SECONDS,
  );
  const allowed = count <= cap;
  return {
    allowed,
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(((windowIndex + 1) * windowMs - now) / 1000)),
  };
}

/**
 * Build the limiter the submission and backing ports consume.
 *
 * @param runtime - The platform's cache, clock and validated configuration.
 */
export function createSubmissionRateLimits(
  runtime: SubmissionLimitRuntime,
): SubmissionRateLimitPort {
  return {
    async consume(input) {
      const cap = configuredCap(runtime, input.bucket);
      return consumeDaily(runtime, 'submission-limit', input.bucket, input.subject, cap);
    },
  };
}

/**
 * Build the limiter the comment, report and appeal ports consume.
 *
 * `C-019` and `C-022` name their own buckets, declared in the platform schema; the limiter reads the
 * operator's cap by that name, and still refuses a bucket it does not own rather than silently
 * allowing it.
 *
 * @param runtime - The platform's cache, clock and validated configuration.
 */
export function createDiscourseRateLimits(
  runtime: SubmissionLimitRuntime,
): DiscourseRateLimitPort & LegalRateLimitPort {
  return {
    async consume(input) {
      const cap = discourseCap(runtime, input.bucket);
      return consumeDaily(runtime, 'discourse-limit', input.bucket, input.subject, cap);
    },
  };
}
