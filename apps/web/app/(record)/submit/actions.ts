'use server';

/**
 * The Submission Form's server actions (`C-012`, `C-013`, `C-014`, `C-016`, `C-017`,
 * `screens/06-submission-form.md`).
 *
 * Every post from the screen reaches one of these actions as a plain form request, so the screen
 * works with scripting disabled. The shape of each answer is a redirect: a refusal returns the
 * resident's values through an opaque server-side echo and names the failing field, and a success
 * returns a reference or a status the page renders. Nothing a resident typed enters the URL.
 *
 * Each write is re-validated at this boundary through the domain's own readers, then executed inside
 * one database transaction so the record, its legal case, its search row, its audit event and its
 * analytics join commit together or not at all (`C-090`, `NFR-028`). The idempotency key the form
 * carries is the one the domain records, so a double submit replays the recorded answer.
 *
 * The Similar Submission sheet's two actions are here rather than in its own folder because they
 * share the echo store, the transaction wrapper and the refusal mapping with the form; the component
 * receives them as props and renders no decision itself.
 */
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  backSubmission as backSubmissionUseCase,
  correctMyDetails,
  discardDraftAttachments,
  discardSubmissionDraft as discardSubmissionDraftUseCase,
  findSimilarSubmissions,
  isDraftExpired,
  isSubmissionReference,
  publishSubmission as publishSubmissionUseCase,
  validatePublication,
  saveSubmissionDraft as saveSubmissionDraftUseCase,
  type BackingFailure,
  type CorrectMyDetailsResult,
  type SimilarSubmissionCandidate,
  type SubmissionCaller,
  type SubmissionFailure,
} from '@odp/domain';
import { createSubmissionDraftRepository, createSubmissionRepository, withTransaction, type TransactionScope } from '@odp/db';
import {
  actionRefusal,
  readActionRequest,
  type ActionFailureEnvelope,
} from '../../../lib/http/rate-limit';
import { LOCALE_COOKIE, readLocaleValue } from '../../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../../lib/session/session-cookies';
import { getMyRecordRuntime } from '../me/_lib/runtime';
import {
  draftInput,
  fieldValue,
  isDraftIdentifier,
  publicationInput,
  readSubmissionForm,
  readSuggestionBackingForm,
  type SubmissionFields,
  type SubmissionFormPost,
} from './_lib/fields';
import { forgetDraft, rememberDraft } from './_lib/draft-cookie';
import {
  buildBackingPorts,
  buildSubmissionPorts,
  emitFormEvent,
  getSubmissionRuntime,
  resolveSubmitSession,
  similarityBand,
  type SubmissionRuntime,
  type SubmitLocale,
} from './_lib/runtime';
import {
  clearEcho,
  newEchoKey,
  saveEcho,
  type SuggestedCandidate,
} from './_lib/state-store';
import { readPostedDescriptions, savePostedDescriptions, type PostedDescription } from '../../../lib/media/descriptions';
import {
  adoptPublishedAttachments,
  readPublicationGate,
  type PublicationAttachmentGate,
} from '../../../lib/media/publication';
import { createAttachmentPorts } from '../../../lib/media/ports';

/** The screen, and the registration door a signed-out visitor is sent through. */
const SCREEN_PATH = '/submit';
const REGISTRATION_PATH = '/join';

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
 * The use cases return a `C-001` refusal rather than throwing, so the wrapper carries the refusal out
 * as a sentinel: that aborts the transaction, and the refusal is returned unchanged to the action.
 */
async function inTransaction<T extends { readonly ok: boolean }>(
  runtime: SubmissionRuntime,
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

/** The `C-001` wait a refusal carried, or `null`. */
function waitSecondsOf(failure: SubmissionFailure | BackingFailure): number | null {
  const seconds = failure.meta?.retryAfterSeconds;
  return typeof seconds === 'number' && Number.isFinite(seconds) ? Math.ceil(seconds) : null;
}

/** Writes the echo and returns to the form with a reason token and the failure's field map. */
async function returnWith(
  runtime: SubmissionRuntime,
  memberId: string,
  fields: SubmissionFields,
  error: string,
  options: {
    readonly fieldErrors?: Readonly<Record<string, string>>;
    readonly waitSeconds?: number | null;
  } = {},
): Promise<never> {
  const key = newEchoKey();
  try {
    await saveEcho(runtime.platform.cache, key, {
      memberId,
      fields,
      fieldErrors: options.fieldErrors ?? {},
      candidates: null,
    });
  } catch {
    // The echo store is down; the outcome is still stated, though the values cannot be returned.
    const fallback =
      error === 'draft_failed' || error === 'draft_held' || error === 'draft_expired'
        ? 'draft_failed'
        : 'publish_failed';
    redirect(`${SCREEN_PATH}?e=${fallback}`);
  }
  const params = new URLSearchParams({ e: error, k: key });
  if (options.waitSeconds !== undefined && options.waitSeconds !== null) {
    params.set('d', String(options.waitSeconds));
  }
  redirect(`${SCREEN_PATH}?${params.toString()}`);
}

/** The field map a refusal carries, in the string form the echo stores. */
function fieldMap(fields: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return fields;
}

/** The member session, or the state that stops the action (`C-001`). */
async function requireMember(): Promise<
  | { readonly kind: 'member'; readonly id: string; readonly locale: SubmitLocale }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'degraded' }
> {
  const session = await resolveSubmitSession(await presentedMemberSessionToken());
  if (session.kind === 'signed-out') return { kind: 'signed-out' };
  if (session.kind === 'degraded') return { kind: 'degraded' };
  return { kind: 'member', id: session.member.id, locale: session.member.locale };
}

/** The `C-012` draft save (`screens/06`: "Save and finish later"). */
async function saveDraft(
  runtime: SubmissionRuntime,
  memberId: string,
  locale: SubmitLocale,
  correlationId: string | undefined,
  fields: SubmissionFields,
  idempotencyKey: string,
): Promise<never> {
  const caller: SubmissionCaller = {
    kind: 'member',
    memberId,
    ...(correlationId === undefined ? {} : { correlationId }),
  };
  const result = await inTransaction(runtime, (scope) =>
    saveSubmissionDraftUseCase(
      caller,
      buildSubmissionPorts(scope, runtime.platform, memberId, locale, correlationId),
      draftInput(fields, idempotencyKey),
    ),
  );

  if (!result.ok) {
    const error =
      result.code === 'NOT_FOUND'
        ? 'draft_expired'
        : result.code === 'POLICY_VIOLATION'
          ? 'draft_held'
          : result.code === 'VALIDATION_FAILED'
            ? 'invalid'
            : 'draft_failed';
    if (result.code === 'NOT_FOUND') await forgetDraft();
    return returnWith(runtime, memberId, fields, error, {
      fieldErrors: fieldMap(result.fields),
    });
  }

  if (!('queued' in result)) {
    await rememberDraft(result.id);
  }
  redirect(`${SCREEN_PATH}?st=draft_saved`);
}

/** Stores the sheet's candidates and returns to the page that renders it (`C-016`). */
async function showSimilarSheet(
  runtime: SubmissionRuntime,
  memberId: string,
  fields: SubmissionFields,
  candidates: readonly SimilarSubmissionCandidate[],
): Promise<never> {
  const submissions = createSubmissionRepository(runtime.database.db);
  const rows: SuggestedCandidate[] = [];
  for (const candidate of candidates) {
    let status: SuggestedCandidate['status'] = null;
    try {
      const row = await submissions.findByReference(candidate.reference);
      status = row?.status ?? null;
    } catch {
      // The sheet still shows the words the suggestion carried; the status is the only casualty.
      status = null;
    }
    rows.push({
      submissionId: candidate.submissionId,
      reference: candidate.reference,
      body: candidate.body,
      backingCount: candidate.backingCount,
      similarityScore: candidate.similarityScore,
      rank: candidate.rank,
      status,
    });
  }

  const key = newEchoKey();
  try {
    await saveEcho(runtime.platform.cache, key, {
      memberId,
      fields,
      fieldErrors: {},
      candidates: rows,
    });
  } catch {
    // The suggestion cannot be carried to the next request; the resident retries from the form.
    redirect(`${SCREEN_PATH}?e=publish_failed`);
  }
  redirect(`${SCREEN_PATH}?s=${key}`);
}

/** The `C-014` publication, after validation, the out-of-area answer and the similarity check. */
async function publish(
  runtime: SubmissionRuntime,
  memberId: string,
  locale: SubmitLocale,
  correlationId: string | undefined,
  post: SubmissionFormPost,
  descriptions: readonly PostedDescription[],
): Promise<never> {
  const fields = post.fields;
  const caller: SubmissionCaller = {
    kind: 'member',
    memberId,
    ...(correlationId === undefined ? {} : { correlationId }),
  };

  // `C-014` names every missing requirement, so the resident fixes the form in one pass. The
  // domain's own reader decides, so this layer cannot disagree with the publication that follows,
  // and the same validation emits `EVT-013` when the submission is refused before publication.
  const invalid = await validatePublication(
    caller,
    buildSubmissionPorts(runtime.database.db, runtime.platform, memberId, locale, correlationId),
    publicationInput(fields, { idempotencyKey: '' }),
  );
  if (invalid !== null) {
    return returnWith(runtime, memberId, fields, 'invalid', {
      fieldErrors: fieldMap(invalid.fields ?? {}),
    });
  }

  // `screens/06`: a location outside Oyo State is stated before the record is made, with the option
  // to continue. The confirmation is a second post, so nothing is published by surprise.
  if (fields.locationScope === 'out_of_state' && !post.confirmOutOfArea) {
    return returnWith(runtime, memberId, fields, 'out_of_area');
  }

  const continuedFromSuggestion = post.continuedFromSuggestion && post.echoKey !== null;
  if (!continuedFromSuggestion) {
    // The deterministic exact and near-string match is the shipped path: `release.md` keeps the
    // similar-submission flag off until NFR-050 passes and ships the exact-match fallback on. The
    // flag only decides whether the model capability may rank the same set; with no inference client
    // composed into this deployable, the deterministic set is what the sheet shows (`C-079`).
    const similar = await findSimilarSubmissions(
      caller,
      buildSubmissionPorts(runtime.database.db, runtime.platform, memberId, locale, correlationId),
      { body: fields.body },
    );
    if (similar.ok && similar.candidates.length > 0) {
      const top = similar.candidates[0];
      // `EVT-011`: the sheet is opening. The choice (`EVT-014`) and its model outcome (`EVT-039` or
      // `EVT-040`) are emitted where the author's decision is known, not here.
      await emitFormEvent(runtime, memberId, locale, correlationId, {
        name: 'similar_submission_shown',
        properties: {
          candidate_count: similar.candidates.length,
          top_similarity_band: similarityBand(top?.similarityScore ?? 0),
        },
      });
      return showSimilarSheet(runtime, memberId, fields, similar.candidates);
    }
    // A suggestion that cannot be produced is advisory only: `C-016` says the draft stays
    // publishable, so a refusal here publishes with no suggestion rather than blocking.
  }

  // `C-014` / `FEAT-015`: every capture must belong to the draft, be processed and described, and
  // the publish action waits while one is transferring or awaiting its scan. A description the
  // resident typed is written first, so the gate reads the same words the form posted.
  const draftId = fields.draftId;
  let release: PublicationAttachmentGate | null = null;
  if (draftId !== null) {
    const draft = await createSubmissionDraftRepository(runtime.database.db)
      .findById(draftId)
      .catch(() => null);
    if (draft !== null && draft.authorId !== memberId) {
      return returnWith(runtime, memberId, fields, 'draft_expired');
    }
    if (
      draft !== null &&
      isDraftExpired(
        draft.expiresAt,
        runtime.platform.clock.now().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      )
    ) {
      return returnWith(runtime, memberId, fields, 'draft_expired');
    }
    if (draft !== null && draft.status === 'held_for_review') {
      return returnWith(runtime, memberId, fields, 'draft_held');
    }
    const saved = await savePostedDescriptions(
      runtime.database.db,
      runtime.platform,
      caller,
      draftId,
      descriptions,
    );
    if (saved !== null) {
      return returnWith(runtime, memberId, fields, 'invalid', {
        fieldErrors: fieldMap(saved.fields),
      });
    }
    release = await readPublicationGate(runtime.database.db, runtime.platform, draftId);
    if (!release.ok) {
      const cause = release.causes[0]?.cause;
      const error =
        cause === 'ATTACHMENT_PROCESSING'
          ? 'attachment_processing'
          : cause === 'ATTACHMENT_SCAN_PENDING'
            ? 'attachment_scan_pending'
            : cause === 'ATTACHMENT_PROCESSING_FAILED'
              ? 'attachment_failed'
              : cause === 'ATTACHMENT_STORE_UNAVAILABLE'
                ? 'attachment_unavailable'
                : 'attachment_refused';
      return returnWith(runtime, memberId, fields, error, {
        fieldErrors: fieldMap(release.fields as Readonly<Record<string, string>>),
      });
    }
  }

  const withheldByScan =
    release !== null && release.ok && release.release.publication === 'withheld';

  const input = {
    ...publicationInput(
      {
        ...fields,
        // A scan match holds the whole submission: the domain's withheld status and its legal case
        // are the record's own path, so the publication is asked for a withheld creation.
        containsNamedEntity: fields.containsNamedEntity || withheldByScan,
      },
      {
        idempotencyKey: post.idempotencyKey,
        ...(continuedFromSuggestion ? { similarSubmissionChoice: 'continued' as const } : {}),
      },
    ),
    // The draft is discarded after its media are adopted, never before: the attachment parent moves
    // only through publication (`C-014`, `C-058`).
    draftId: null,
  };

  const result = await inTransaction(runtime, async (scope) => {
    const published = await publishSubmissionUseCase(
      caller,
      buildSubmissionPorts(scope, runtime.platform, memberId, locale, correlationId),
      input,
    );
    if (published.ok && published.queued !== true) {
      if (draftId !== null) {
        await adoptPublishedAttachments(scope, draftId, published.submission.id);
      }
    }
    return published;
  });

  if (!result.ok) {
    if (result.code === 'VALIDATION_FAILED') {
      return returnWith(runtime, memberId, fields, 'invalid', {
        fieldErrors: fieldMap(result.fields),
      });
    }
    if (result.code === 'RATE_LIMITED') {
      return returnWith(runtime, memberId, fields, 'rate_limited', {
        waitSeconds: waitSecondsOf(result),
      });
    }
    if (result.code === 'NOT_FOUND') {
      await forgetDraft();
      return returnWith(runtime, memberId, fields, 'draft_expired');
    }
    if (result.code === 'POLICY_VIOLATION') {
      return returnWith(runtime, memberId, fields, 'draft_held');
    }
    return returnWith(runtime, memberId, fields, 'publish_failed');
  }

  await forgetDraft();

  if (!('queued' in result) || result.queued !== true) {
    if (continuedFromSuggestion) {
      await emitFormEvent(runtime, memberId, locale, correlationId, {
        name: 'duplicate_choice_recorded',
        properties: { choice: 'continued' },
      });
      await emitFormEvent(runtime, memberId, locale, correlationId, {
        name: 'model_suggestion_rejected',
        properties: { capability: 'similar_submission' },
      });
    }
    if (post.echoKey !== null) await clearEcho(runtime.platform.cache, post.echoKey);
    const params = new URLSearchParams({
      st: 'published',
      ref: result.submission.reference,
      r: result.submission.status,
    });
    redirect(`${SCREEN_PATH}?${params.toString()}`);
  }

  redirect(`${SCREEN_PATH}?st=published&r=queued`);
}

/**
 * Creates or updates the draft an upload hangs from (`C-012`, `C-094`).
 *
 * The upload route needs a `sdr_` identifier before it can accept a file. When the form has no
 * draft yet, the client calls this action with the words already typed, receives the new draft's
 * identifier and carries it into the upload and the form. The action never redirects and never
 * publishes: it is the same `C-012` save the Save control posts, returned to the caller instead of
 * rendered.
 *
 * @param fields - The form's visible values at the moment of the first upload.
 */
export async function ensureDraftForUpload(
  fields: SubmissionFields,
): Promise<{ readonly draftId: string | null; readonly error: string | null }> {
  const member = await requireMember();
  if (member.kind === 'signed-out') return { draftId: null, error: 'session' };
  if (member.kind === 'degraded') return { draftId: null, error: 'session' };

  const runtime = await getSubmissionRuntime();
  const result = await inTransaction(runtime, (scope) =>
    saveSubmissionDraftUseCase(
      { kind: 'member', memberId: member.id },
      buildSubmissionPorts(scope, runtime.platform, member.id, member.locale),
      draftInput(fields, randomUUID()),
    ),
  );

  if (!result.ok) {
    const error =
      result.code === 'NOT_FOUND'
        ? 'draft_expired'
        : result.code === 'POLICY_VIOLATION'
          ? 'draft_held'
          : 'draft_failed';
    return { draftId: null, error };
  }
  if ('queued' in result) return { draftId: null, error: 'draft_failed' };
  await rememberDraft(result.id);
  return { draftId: result.id, error: null };
}

/**
 * `C-012`: keep the resident's private draft.
 *
 * The form's Save control posts here. A draft is never public, and a save against an identifier that
 * has expired is the same `NOT_FOUND` as one that never existed.
 *
 * @param formData - Every field the form rendered and the render's idempotency key.
 */
export async function saveSubmissionDraft(formData: FormData): Promise<void>;
export async function saveSubmissionDraft(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const post = readSubmissionForm(formData);
  const member = await requireMember();
  if (member.kind === 'signed-out') redirect(REGISTRATION_PATH);
  if (member.kind === 'degraded') redirect(`${SCREEN_PATH}?e=session`);

  const runtime = await getSubmissionRuntime();
  return saveDraft(
    runtime,
    member.id,
    member.locale,
    request.correlation.correlationId,
    post.fields,
    post.idempotencyKey,
  );
}

/**
 * `C-014`: publish the resident's submission.
 *
 * The form's Publish control and the Similar Submission sheet's Continue control both post here; the
 * sheet carries `similarChoice:"continued"`, which is the choice the record keeps.
 *
 * @param formData - Every field the form rendered, the out-of-area confirmation and the render's key.
 */
export async function publishSubmission(formData: FormData): Promise<void>;
export async function publishSubmission(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const post = readSubmissionForm(formData);
  const member = await requireMember();
  if (member.kind === 'signed-out') redirect(REGISTRATION_PATH);
  if (member.kind === 'degraded') redirect(`${SCREEN_PATH}?e=session`);

  const runtime = await getSubmissionRuntime();
  return publish(
    runtime,
    member.id,
    member.locale,
    request.correlation.correlationId,
    post,
    readPostedDescriptions(formData),
  );
}

/**
 * The Similar Submission sheet's backing action (`C-017`).
 *
 * `screens/06` opens this sheet from the publication flow, and its Back control records one backing
 * against the existing submission and opens that record instead. The write is the same `C-017`
 * action the submission detail renders, with the sheet as its second entry point.
 */
export async function backSubmission(formData: FormData): Promise<void>;
export async function backSubmission(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const post = readSuggestionBackingForm(formData);
  const member = await requireMember();
  if (member.kind === 'signed-out') redirect(REGISTRATION_PATH);
  if (member.kind === 'degraded') redirect(`${SCREEN_PATH}?e=session`);

  const runtime = await getSubmissionRuntime();
  const correlationId = request.correlation.correlationId;
  const sheet = post.echoKey === null ? '' : `s=${post.echoKey}&`;

  if (!isSubmissionReference(post.reference)) {
    redirect(`${SCREEN_PATH}?${sheet}e=back_failed`);
  }

  const caller: SubmissionCaller = {
    kind: 'member',
    memberId: member.id,
    ...(correlationId === undefined ? {} : { correlationId }),
  };
  const result = await inTransaction(runtime, (scope) =>
    backSubmissionUseCase(
      caller,
      buildBackingPorts(scope, runtime.platform, member.id, member.locale, correlationId),
      {
        reference: post.reference,
        ...(post.idempotencyKey === '' ? {} : { idempotencyKey: post.idempotencyKey }),
      },
    ),
  );

  if (!result.ok) {
    const error =
      result.code === 'CONFLICT_DUPLICATE_BACKING'
        ? 'back_duplicate'
        : result.code === 'POLICY_VIOLATION' && result.cause === 'WARD_UNRESOLVED'
          ? 'back_ward'
          : result.code === 'POLICY_VIOLATION' && result.cause === 'SUBMISSION_WITHDRAWN'
            ? 'back_withdrawn'
            : result.code === 'RATE_LIMITED'
              ? 'back_limited'
              : 'back_failed';
    const wait = error === 'back_limited' ? waitSecondsOf(result) : null;
    const suffix = wait === null ? '' : `&d=${wait}`;
    redirect(`${SCREEN_PATH}?${sheet}e=${error}${suffix}`);
  }

  // `EVT-014` and `EVT-039`: the author accepted the suggestion. The acceptance is recorded here,
  // where the backing succeeded, rather than by the gateway that proposed it.
  await emitFormEvent(runtime, member.id, member.locale, correlationId, {
    name: 'duplicate_choice_recorded',
    properties: { choice: 'backed' },
  });
  await emitFormEvent(runtime, member.id, member.locale, correlationId, {
    name: 'model_suggestion_accepted',
    properties: { capability: 'similar_submission', rank: post.rank },
  });
  if (post.echoKey !== null) await clearEcho(runtime.platform.cache, post.echoKey);

  redirect(`${SCREEN_PATH}?st=backed&ref=${post.reference}`);
}

/**
 * Discards the resident's own private draft (`C-013`).
 *
 * @param formData - The draft identifier the restored form carries.
 */
export async function discardSubmissionDraft(formData: FormData): Promise<void>;
export async function discardSubmissionDraft(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const draftId = fieldValue(formData, 'draftId');
  if (!isDraftIdentifier(draftId)) redirect(`${SCREEN_PATH}?e=draft_missing`);

  const member = await requireMember();
  if (member.kind === 'signed-out') redirect(REGISTRATION_PATH);
  if (member.kind === 'degraded') redirect(`${SCREEN_PATH}?e=session`);

  const runtime = await getSubmissionRuntime();
  const result = await inTransaction(runtime, async (scope) => {
    // `C-013` / `C-094`: a discarded draft discards its never-published media first, so no stored
    // object outlives the draft that held it.
    const discardedMedia = await discardDraftAttachments(
      {
        kind: 'member',
        memberId: member.id,
        correlationId: request.correlation.correlationId,
      },
      createAttachmentPorts(scope, runtime.platform),
      { draftId },
    );
    if (!discardedMedia.ok) throw new Refused(discardedMedia);
    return discardSubmissionDraftUseCase(
      {
        kind: 'member',
        memberId: member.id,
        correlationId: request.correlation.correlationId,
      },
      buildSubmissionPorts(
        scope,
        runtime.platform,
        member.id,
        member.locale,
        request.correlation.correlationId,
      ),
      { draftId, idempotencyKey: randomUUID() },
    );
  });

  await forgetDraft();
  if (!result.ok) {
    const error = result.code === 'NOT_FOUND' ? 'draft_expired' : 'draft_failed';
    redirect(`${SCREEN_PATH}?e=${error}`);
  }
  redirect(`${SCREEN_PATH}?st=draft_discarded`);
}

/** Writes the locale cookie so the record follows the account's language (`C-001` Locale). */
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
 * The Footer's language switch on this screen (`C-033`, `C-039`).
 *
 * The shared footer posts here so the reader returns to the form in the language they chose; the
 * contract rewrites the account's three locale fields together.
 *
 * @param formData - The `locale` field the footer's switch posts.
 */
export async function changeSubmitLocaleAction(formData: FormData): Promise<void>;
export async function changeSubmitLocaleAction(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const locale = readLocaleValue(String(formData.get('locale') ?? ''));
  if (locale === null) redirect(SCREEN_PATH);

  const session = await resolveSubmitSession(await presentedMemberSessionToken());
  if (session.kind !== 'member') {
    await rememberLocale(locale);
    redirect(SCREEN_PATH);
  }

  const { ports } = await getMyRecordRuntime();
  const member = await ports.members.get(session.member.id).catch(() => null);
  if (member === null) {
    await rememberLocale(locale);
    redirect(SCREEN_PATH);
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
  redirect(SCREEN_PATH);
}
