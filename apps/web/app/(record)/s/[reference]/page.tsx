/**
 * Submission Detail - `docs/OyoDigitalParliament/screens/07-submission-detail.md`, wired to
 * `C-023` (the public record read), `C-015` (withdrawal), `C-017` (backing) and `C-018` (backing
 * withdrawal).
 *
 * The screen states resolve on the server wherever a datum decides them:
 *
 * - **Awaiting decision / Overdue** - the twenty-one-day clock runs from publication. The countdown
 *   is the record's own due date; past it the derived `overdue` flag renders the label and the link
 *   to the public ledger.
 * - **Decided / Declined / Referred** - the decision block in full, with the commitment an accepted
 *   decision created and, for a refer, the named authority and the statement that the campaign
 *   cannot act.
 * - **Out of area** - the notice with no decision promise, and no answer-rate count.
 * - **Withheld** - the legal note and no body text; the record stays in the ledger.
 * - **Withdrawn** - the withdrawal note and the backings the submission gathered.
 * - **Thread locked / No comments yet** - the discussion's own states.
 * - **Signed out** - the discussion stays readable; Back this opens the sign-in prompt.
 * - **Error** - a read that could not answer renders a retry, never a decision without its
 *   submission.
 *
 * The screen files' Loading state is deliberately not a route `loading.tsx`: a streamed segment
 * delivers the record inside a hidden boundary that only scripting reveals, and this public record
 * must render its primary content with scripting disabled (`apps/web/AGENTS.md` Discipline). The
 * document is buffered instead, so the record - and a genuine 404 for an unknown reference - is
 * complete in the first response; the wait before that response is the browser's own loading state.
 * The absence of the boundaried skeleton is reported to the coordinator against the screen's state
 * table.
 *
 * The public record is read through `C-023`; the viewer's own relation - author, or backing state -
 * is read through the member's own `C-032`, because the public contract carries neither. No member
 * identifier, name or ward description enters the address.
 */
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isSubmissionReference } from '@odp/domain';
import { Notice, focusRingClasses } from '@odp/ui';
import { interpolate } from '../../../../lib/i18n/format';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { getMessages, type LaunchLocale } from '../../../../messages';
import { presentedMemberSessionToken } from '../../../../lib/session/session-cookies';
import { backSubmissionAction, withdrawBackingAction, withdrawSubmissionAction } from './actions';
import { noticeForOutcome } from './_lib/outcome';
import {
  getDetailRuntime,
  readDetailRecord,
  readViewerState,
  readWardNames,
  resolveDetailSession,
} from './_lib/runtime';
import { buildDetailView } from './_lib/view';
import { SubmissionDetailScreen } from './_shared/screen';
import { formatRecordDate } from '../../me/_lib/dates';

/** A `C-001` instant: the only form the legal review's date is rendered from. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** A `C-023` comment cursor, as the repository issues it. */
const COMMENT_CURSOR = /^cur_[0-9A-Z]{4,26}$/;

interface SubmissionDetailPageProps {
  readonly params: Promise<{ readonly reference: string }>;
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

export async function generateMetadata({
  params,
}: {
  readonly params: Promise<{ readonly reference: string }>;
}): Promise<Metadata> {
  const { reference } = await params;
  const copy = getMessages(await resolveLocale()).submissionDetail;
  return {
    title: isSubmissionReference(reference)
      ? interpolate(copy.pageTitle, { reference })
      : copy.title,
  };
}

export default async function SubmissionDetailPage({
  params,
  searchParams,
}: SubmissionDetailPageProps) {
  const { reference } = await params;
  if (!isSubmissionReference(reference)) notFound();

  const query = await searchParams;
  const rawCursor = queryValue(query, 'c');
  const cursor = rawCursor !== null && COMMENT_CURSOR.test(rawCursor) ? rawCursor : null;

  const token = await presentedMemberSessionToken();
  const session = await resolveDetailSession(token);
  const locale: LaunchLocale =
    session.kind === 'member' ? session.member.locale : await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.submissionDetail;

  const runtime = await getDetailRuntime();
  const result = await readDetailRecord(runtime, reference, cursor);

  if (!result.ok) {
    if (result.code === 'NOT_FOUND') notFound();
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-xl px-lg py-xl">
        <Notice
          tone="error"
          role="alert"
          title={copy.errorHeading}
          action={
            <a
              href={`/s/${reference}`}
              className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.retry}
            </a>
          }
        >
          {copy.errorBody}
        </Notice>
      </div>
    );
  }

  const record = result.record;
  const viewer =
    session.kind === 'member' ? await readViewerState(runtime, session.member.id, reference) : null;

  const wardIds = record.submission.backing.wardSpread.map((row) => row.wardId);
  const wardNames =
    wardIds.length === 0 ? new Map<string, string>() : await readWardNames(runtime, wardIds);

  const nextCursor = result.page.nextCursor;
  const moreHref =
    nextCursor === null ? null : `/s/${reference}?c=${encodeURIComponent(nextCursor)}`;

  const rawReview = queryValue(query, 'r');
  const reviewDate =
    rawReview !== null && INSTANT.test(rawReview) ? formatRecordDate(locale, rawReview) : null;
  const notice = noticeForOutcome(messages, locale, {
    status: queryValue(query, 'st'),
    error: queryValue(query, 'e'),
    waitSeconds: retrySeconds(queryValue(query, 'd')),
    reviewDate,
  });

  const signedIn = session.kind === 'member';
  const wardResolved =
    session.kind === 'member' &&
    session.member.wardStatus === 'resolved' &&
    session.member.wardId !== undefined;

  return (
    <SubmissionDetailScreen
      messages={messages}
      view={buildDetailView(messages, locale, record, wardNames, moreHref)}
      actions={{
        back: backSubmissionAction,
        unback: withdrawBackingAction,
        withdrawSubmission: withdrawSubmissionAction,
      }}
      notice={notice}
      signedIn={signedIn}
      wardResolved={wardResolved}
      viewer={viewer}
      idempotency={{ back: randomUUID(), unback: randomUUID(), withdraw: randomUUID() }}
    />
  );
}
