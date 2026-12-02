/**
 * `/submit` — the Submission Form (`docs/OyoDigitalParliament/screens/06-submission-form.md`,
 * `C-012`, `C-013`, `C-014`, `C-016`, `C-017`, `FEAT-003`).
 *
 * The screen states resolve on the server wherever a datum decides them:
 *
 * - **Empty / Issue mode** — the form with the issue fields; proposal mode adds the cost band and
 *   authority in place (the client boundary hides them visually, the server still owns the rule).
 * - **Draft restored / Draft expired** — the private draft the browser's cookie names, or the notice
 *   that it has gone. A draft is never public and its identifier never appears in the URL.
 * - **Validation error / Publish failed / Rate limited / Out of area** — the action returns a token
 *   and an opaque echo; every field keeps what the resident typed and each failure sits under its
 *   control.
 * - **Submitting** — the form's client boundary disables the fields and marks the pressed control.
 * - **Success / Held for legal review / Queued** — the publication's reference and the state it
 *   started in, rendered as the screen's closing panel.
 * - **Similar Submission sheet** — the candidates the exact-match path found, with backing and
 *   continuing as the resident's two choices; it opens only while the release flag is on.
 * - **Error** — the session or a draft read could not answer; the form is replaced by a retry.
 *
 * A signed-out visitor is sent to registration before the form accepts text. No personal value enters
 * the URL, the echo key, the draft cookie or an event payload.
 *
 * There is deliberately no route-level `loading.tsx` on this segment: that boundary would stream
 * the skeleton first and, with scripting disabled, the fallback would be the only visible content
 * instead of the form. The page resolves into the buffered response, so the form and its
 * server-action post arrive as server HTML (`apps/web/AGENTS.md` Discipline).
 */
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { SubmissionDraft } from '@odp/domain';
import { getMessages, type LaunchLocale } from '../../../messages';
import { resolveLocale } from '../../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../../lib/session/session-cookies';
import {
  backSubmission,
  discardSubmissionDraft,
  ensureDraftForUpload,
  publishSubmission,
  saveSubmissionDraft,
} from './actions';
import { readDraftCookie } from './_lib/draft-cookie';
import { readDraftAttachments } from './_lib/attachments';
import { EMPTY_FIELDS, fieldsFromDraft, isOpaqueKey } from './_lib/fields';
import { describeOutcome, fieldMessages } from './_lib/outcome';
import {
  getSubmissionRuntime,
  readMemberDraft,
  readWardName,
  resolveSubmitSession,
} from './_lib/runtime';
import { readEcho, type SubmissionEcho } from './_lib/state-store';
import { SubmitScreen, type OpenSimilarSheet } from './_shared/screen';

/** The registration door a signed-out visitor is sent through (`screens/06` Edge Cases). */
const REGISTRATION_PATH = '/join';

export async function generateMetadata(): Promise<Metadata> {
  return { title: getMessages(await resolveLocale()).submit.title };
}

interface SubmitPageProps {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}

/** Reads one query value as a single string, or `null`. */
function queryValue(
  query: Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string | null {
  const raw = query[name];
  return typeof raw === 'string' ? raw : null;
}

/** A retry count in the query, or `null`; anything outside a whole second count is dropped. */
function retrySeconds(value: string | null): number | null {
  if (value === null || !/^[0-9]{1,6}$/.test(value)) return null;
  return Number.parseInt(value, 10);
}

export default async function SubmitPage({ searchParams }: SubmitPageProps) {
  const query = await searchParams;
  const session = await resolveSubmitSession(await presentedMemberSessionToken());

  if (session.kind === 'signed-out') redirect(REGISTRATION_PATH);

  const locale: LaunchLocale =
    session.kind === 'member' ? session.member.locale : await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.submit;

  // The session store did not answer: the form's error state, not a signed-out verdict.
  if (session.kind === 'degraded') {
    return (
      <SubmitScreen
        locale={locale}
        action={publishSubmission}
        saveAction={saveSubmissionDraft}
        backAction={backSubmission}
        continueAction={publishSubmission}
        discardAction={discardSubmissionDraft}
        ensureDraft={ensureDraftForUpload}
        wardLabel={copy.wardUnresolved}
        wardResolved={false}
        fields={EMPTY_FIELDS}
        fieldErrors={{}}
        idempotencyKey={randomUUID()}
        draftId={null}
        attachments={[]}
        draftRestored={false}
        restoreLocal={false}
        outOfAreaConfirmation={false}
        notice={null}
        panel={null}
        sheet={null}
        errorState
      />
    );
  }

  const member = session.member;
  const runtime = await getSubmissionRuntime();
  const wardName = await readWardName(member.wardId);
  const wardResolved = member.wardStatus === 'resolved' && wardName !== null;
  const wardLabel = wardResolved && wardName !== null ? wardName : copy.wardUnresolved;

  const fresh = queryValue(query, 'fresh') === '1';
  const draftId = fresh ? null : await readDraftCookie();
  let draft: SubmissionDraft | null = null;
  let draftExpired = false;
  let draftUnavailable = false;
  if (draftId !== null) {
    const reading = await readMemberDraft(runtime, member.id, draftId);
    draft = reading.draft;
    draftExpired = reading.expired;
    draftUnavailable = reading.failed;
  }

  const echoKeyRaw = queryValue(query, 's') ?? queryValue(query, 'k');
  const echoKey = echoKeyRaw !== null && isOpaqueKey(echoKeyRaw) ? echoKeyRaw : null;
  let echo: SubmissionEcho | null = null;
  if (echoKey !== null) {
    try {
      echo = await readEcho(runtime.platform.cache, echoKey, member.id);
    } catch {
      echo = null;
    }
  }

  const sheetKey = queryValue(query, 's');
  const sheetRequested = sheetKey !== null && isOpaqueKey(sheetKey);
  const candidates = echo?.candidates ?? null;
  const sheet: OpenSimilarSheet | null =
    sheetRequested && echoKey !== null && candidates !== null && candidates.length > 0
      ? {
          candidates,
          echoKey,
          backKeys: candidates.map(() => randomUUID()),
          continueIdempotencyKey: randomUUID(),
        }
      : null;

  const queryError = queryValue(query, 'e');
  const error =
    queryError ??
    (sheetRequested && sheet === null ? 'similar_expired' : null) ??
    (draftExpired ? 'draft_expired' : null) ??
    (draftUnavailable ? 'draft_unavailable' : null);

  const outcome = describeOutcome(messages, {
    status: queryValue(query, 'st'),
    error,
    waitSeconds: retrySeconds(queryValue(query, 'd')),
    reference: queryValue(query, 'ref'),
    publishedState: queryValue(query, 'r'),
    locale,
  });

  const fields = echo?.fields ?? (draft === null ? EMPTY_FIELDS : fieldsFromDraft(draft));
  const fieldErrors = fieldMessages(copy, echo?.fieldErrors ?? {});
  const draftRestored =
    draft !== null && echo === null && outcome.notice === null && outcome.panel === null;
  const attachments =
    draft === null
      ? []
      : await readDraftAttachments(runtime.database.db, draft.id, runtime.platform);

  return (
    <SubmitScreen
      locale={locale}
      action={publishSubmission}
      saveAction={saveSubmissionDraft}
      backAction={backSubmission}
      continueAction={publishSubmission}
      discardAction={discardSubmissionDraft}
      ensureDraft={ensureDraftForUpload}
      wardLabel={wardLabel}
      wardResolved={wardResolved}
      fields={fields}
      fieldErrors={fieldErrors}
      idempotencyKey={randomUUID()}
      draftId={fields.draftId}
      attachments={attachments}
      draftRestored={draftRestored}
      restoreLocal={echo === null && draft === null}
      outOfAreaConfirmation={outcome.outOfAreaConfirmation}
      notice={outcome.notice}
      panel={outcome.panel}
      sheet={sheet}
      errorState={false}
    />
  );
}
