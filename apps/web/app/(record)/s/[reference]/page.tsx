/**
 * Submission Detail - `docs/OyoDigitalParliament/screens/07-submission-detail.md`, wired to
 * `C-023` (the public record read), `C-015` (withdrawal), `C-017` (backing), `C-018` (backing
 * withdrawal), `C-019` (comment publication), `C-020` (comment withdrawal), `C-021` (appeal) and
 * `C-022` (content report).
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
 * - **Discussion** - the public thread, plus the author's own removed, held and withdrawn comments,
 *   because `FEAT-006` makes a removal visible in the author's view and `FEAT-014` keeps a held
 *   comment there. A removed comment cites its rule and offers the appeal; a restored comment says
 *   it was removed and restored.
 * - **Signed out** - the discussion stays readable; Back this, Post comment and Report open the
 *   sign-in prompt.
 * - **Error** - a read that could not answer renders a retry, never a decision without its
 *   submission.
 *
 * `C-020` also defines a route handler at `DELETE /api/comments/{commentId}`. That handler is not
 * part of this task's owned paths and is reported to the coordinator; the screen's withdrawal action
 * carries the same authority and failure codes so the screen itself is complete. The moderation
 * routing capability (`C-081`) is not wired into this page; a comment is held through the author's
 * own declaration, which `C-019` names, and the model's advisory label stays off until its
 * evaluation passes.
 *
 * The screen files' Loading state is deliberately not a route `loading.tsx`: a streamed segment
 * delivers the record inside a hidden boundary that only scripting reveals, and this public record
 * must render its primary content with scripting disabled (`apps/web/AGENTS.md` Discipline). The
 * document is buffered instead, so the record - and a genuine 404 for an unknown reference - is
 * complete in the first response; the wait before that response is the browser's own loading state.
 * The absence of the boundaried skeleton is reported to the coordinator against the screen's state
 * table.
 *
 * The public record is read through `C-023`; the viewer's own relation - author, backing state and
 * own comments - is read through the member's own `C-032`, because the public contract carries
 * neither. No member identifier, name or ward description enters the address.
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
import {
  appealRemovalAction,
  backSubmissionAction,
  postCommentAction,
  reportContentAction,
  withdrawBackingAction,
  withdrawCommentAction,
  withdrawSubmissionAction,
} from './actions';
import { isEchoKey, readEcho } from './_lib/echo';
import { noticeForOutcome } from './_lib/outcome';
import {
  getDetailRuntime,
  readDetailRecord,
  readDiscussionRelation,
  readRecordAttachments,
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

  // `C-023` carries neither the viewer's authorship nor the author-only comment states; the
  // relation is read beside it and never widens the public contract. A failed read leaves the
  // public thread intact and says so.
  const relation =
    session.kind === 'member'
      ? await readDiscussionRelation(
          runtime,
          session.member.id,
          record.submission.id,
          record.discussion.comments.map((comment) => comment.id),
        )
      : undefined;

  const echoKey = queryValue(query, 'ce');
  const echo =
    session.kind === 'member' && isEchoKey(echoKey)
      ? await readEcho(runtime.platform.cache, echoKey, session.member.id)
      : null;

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

  const media = await readRecordAttachments(runtime, record.submission.id, record.submission.status);

  const view = buildDetailView(messages, locale, record, wardNames, moreHref, relation, media);

  // One key per form instance: a shared key would be refused as a reused payload when two comments
  // on the same page are reported with different reasons (`C-001`).
  const report = new Map<string, string>();
  const reportMedia = new Map<string, string>();
  const appeal = new Map<string, string>();
  const withdrawComment = new Map<string, string>();
  for (const item of view.media) reportMedia.set(item.id, randomUUID());
  for (const comment of view.discussion.comments) {
    if (comment.reportable) report.set(comment.id, randomUUID());
    if (comment.appealable) appeal.set(comment.id, randomUUID());
    if (comment.withdrawable) withdrawComment.set(comment.id, randomUUID());
  }

  return (
    <SubmissionDetailScreen
      messages={messages}
      view={view}
      actions={{
        back: backSubmissionAction,
        unback: withdrawBackingAction,
        withdrawSubmission: withdrawSubmissionAction,
        postComment: postCommentAction,
        withdrawComment: withdrawCommentAction,
        reportContent: reportContentAction,
        appealRemoval: appealRemovalAction,
      }}
      notice={notice}
      signedIn={signedIn}
      wardResolved={wardResolved}
      viewer={viewer}
      echo={echo}
      idempotency={{
        back: randomUUID(),
        unback: randomUUID(),
        withdraw: randomUUID(),
        comment: randomUUID(),
        reportSubmission: randomUUID(),
        report,
        reportMedia,
        appeal,
        withdrawComment,
      }}
    />
  );
}
