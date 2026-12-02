/**
 * The Submission Detail screen, in every state (`screens/07-submission-detail.md`).
 *
 * The page owns the session, the record, the viewer's own relation and the form echoes; this
 * component renders them and decides nothing. The screen file's order is kept: the submission, its
 * status, the decision (the visual focus), the commitment it created, the backing summary and the
 * discussion.
 *
 * Every sentence arrives from the catalogue. Where a state is carried by a datum - overdue,
 * out of area, withheld, withdrawn, thread locked, no comments - the state renders in place rather
 * than at a route boundary, because only the page can tell them apart.
 *
 * The discussion's report and appeal are composed as native disclosures rather than a modal dialog
 * and a bottom sheet: a dialog cannot open without scripting, and the public record's controls must
 * work in the first response. The disclosure keeps the same title, form and confirmation, and the
 * composition choice is reported in the pull request.
 */
import type { ReactNode } from 'react';
import {
  APPEAL_REASON_MAX_LENGTH,
  COMMENT_BODY_MAX_LENGTH,
  LEGAL_REASON_MAX_LENGTH,
  type SubmissionPillar,
} from '@odp/domain';
import {
  Button,
  CommitmentRow,
  DecisionReasonBlock,
  Disclosure,
  FieldError,
  FieldLabel,
  Notice,
  StatusLabel,
  focusRingClasses,
} from '@odp/ui';
import type { Messages } from '../../../../../messages';
import { interpolate } from '../../../../../lib/i18n/format';
import type { EchoReading } from '../_lib/echo';
import { fieldReasonMessage, type DetailNotice } from '../_lib/outcome';
import type { BackingView, CommentView, DetailStatus, DetailView, RemovalView } from '../_lib/view';
import { MediaGallery } from './media-gallery';

/** The pillar glyph each pillar binds (`.assets/ASSETS.md` A-011 to A-017). */
const PILLAR_ICONS: Record<SubmissionPillar, string> = {
  local_government_autonomy: '/icons/pillars/local-government-autonomy.svg',
  infrastructure: '/icons/pillars/infrastructure.svg',
  health: '/icons/pillars/health.svg',
  education: '/icons/pillars/education.svg',
  economy_and_jobs: '/icons/pillars/economy-and-jobs.svg',
  agriculture_and_minerals: '/icons/pillars/agriculture-and-minerals.svg',
  security: '/icons/pillars/security.svg',
};

/** The shared control classes, matching the text-input primitive's default state. */
const CONTROL_CLASSES =
  'w-full rounded-md border border-border bg-surface px-sm py-sm text-body text-text-primary placeholder:text-text-secondary';
const INVALID_CLASSES = 'border-error-500';

/** The seven writes the screen posts. */
export interface DetailActions {
  readonly back: (formData: FormData) => void | Promise<void>;
  readonly unback: (formData: FormData) => void | Promise<void>;
  readonly withdrawSubmission: (formData: FormData) => void | Promise<void>;
  readonly postComment: (formData: FormData) => void | Promise<void>;
  readonly withdrawComment: (formData: FormData) => void | Promise<void>;
  readonly reportContent: (formData: FormData) => void | Promise<void>;
  readonly appealRemoval: (formData: FormData) => void | Promise<void>;
}

/** One idempotency key per form instance, minted for this render (`C-001`). */
export interface DetailIdempotency {
  readonly back: string;
  readonly unback: string;
  readonly withdraw: string;
  readonly comment: string;
  readonly reportSubmission: string;
  readonly report: ReadonlyMap<string, string>;
  /** One key per media item's report form (`C-022`). */
  readonly reportMedia: ReadonlyMap<string, string>;
  readonly appeal: ReadonlyMap<string, string>;
  readonly withdrawComment: ReadonlyMap<string, string>;
}

/** Everything the screen renders, already resolved by the page. */
export interface SubmissionDetailScreenProps {
  readonly messages: Messages;
  readonly view: DetailView;
  readonly actions: DetailActions;
  /** The notice a returned write produced, if any. */
  readonly notice: DetailNotice | null;
  /** Whether the visitor holds a member session. */
  readonly signedIn: boolean;
  /** Whether the session's ward is resolved, which backing requires (`FEAT-005`). */
  readonly wardResolved: boolean;
  /** The viewer's own relation, or `null` when the member's own record could not be read. */
  readonly viewer: {
    readonly isAuthor: boolean;
    readonly backing: 'active' | 'withdrawn' | 'voided' | null;
  } | null;
  /** One idempotency key per form, minted for this render (`C-001`). */
  readonly idempotency: DetailIdempotency;
  /** The text a refused form returned, when one was written. */
  readonly echo: EchoReading | null;
}

/** The badge: a word, then the token's own shape and colour; no shape for out of area. */
function StatusBadge({ status }: { readonly status: DetailStatus }): ReactNode {
  if (status.key === null) {
    return (
      <span className="inline-flex items-center rounded-sm bg-neutral-100 px-sm py-xs text-caption text-neutral-900">
        {status.word}
      </span>
    );
  }
  return <StatusLabel statusKey={status.key} word={status.word} />;
}

/** One labelled metadata row; the value may be two stacked lines. */
function MetaRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <div className="flex flex-col gap-xs">
      <dt className="text-caption text-text-secondary">{label}</dt>
      <dd className="text-body text-text-primary">{children}</dd>
    </div>
  );
}

/** A whole-attempt notice produced by a returned write. */
function OutcomeNotice({ notice }: { readonly notice: DetailNotice }): ReactNode {
  return (
    <Notice
      tone={notice.tone}
      role={notice.role}
      {...(notice.title === undefined ? {} : { title: notice.title })}
      {...(notice.action === undefined
        ? {}
        : {
            action: (
              <a
                href={notice.action.href}
                className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
              >
                {notice.action.label}
              </a>
            ),
          })}
    >
      {notice.message}
    </Notice>
  );
}

/** The signed-out prompt: the actions named, Continue, and a way back to reading. */
function SignInGate({
  copy,
  message,
  returnPath,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly message: string;
  readonly returnPath: string;
}): ReactNode {
  return (
    <Notice
      tone="neutral"
      title={copy.signIn.heading}
      action={
        <div className="flex flex-wrap gap-sm">
          <a
            href={`/sign-in?returnTo=${encodeURIComponent(returnPath)}`}
            className="inline-flex min-h-button items-center underline underline-offset-2 text-primary-500"
          >
            {copy.signIn.continue}
          </a>
          <a
            href={returnPath}
            className="inline-flex min-h-button items-center underline underline-offset-2 text-text-secondary"
          >
            {copy.signIn.dismiss}
          </a>
        </div>
      }
    >
      {message}
    </Notice>
  );
}

/** The draft a refused form returns, when it belongs to the form being rendered. */
function draftFor(
  echo: EchoReading | null,
  kind: EchoReading['kind'],
  commentId: string | null,
): EchoReading | null {
  if (echo === null || echo.kind !== kind) return null;
  if (commentId !== null && echo.commentId !== commentId) return null;
  return echo;
}

/** One labelled free-text control with its hint and failure. */
function LabelledTextArea({
  id,
  name,
  label,
  hint,
  error,
  value,
  maxLength,
  rows,
}: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly hint: string;
  readonly error: string | null;
  readonly value: string;
  readonly maxLength: number;
  readonly rows: number;
}): ReactNode {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-xs">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <p id={hintId} className="text-small text-text-secondary">
        {hint}
      </p>
      <textarea
        id={id}
        name={name}
        defaultValue={value}
        maxLength={maxLength}
        rows={rows}
        required
        aria-invalid={error === null ? undefined : true}
        aria-describedby={error === null ? hintId : `${hintId} ${errorId}`}
        className={`${CONTROL_CLASSES} ${error === null ? '' : INVALID_CLASSES} ${focusRingClasses}`}
      />
      {error === null ? null : <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

/** The reply form: the member's own words and the named-entity declaration (`C-019`). */
function CommentForm({
  copy,
  messages,
  reference,
  action,
  idempotencyKey,
  draft,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly messages: Messages;
  readonly reference: string;
  readonly action: DetailActions['postComment'];
  readonly idempotencyKey: string;
  readonly draft: EchoReading | null;
}): ReactNode {
  const error = fieldReasonMessage(messages, draft?.fieldError ?? null);
  return (
    <form action={action} className="flex flex-col gap-sm rounded-md border border-border p-md">
      <input type="hidden" name="reference" value={reference} readOnly />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} readOnly />
      <LabelledTextArea
        id="comment-body"
        name="body"
        label={copy.discussion.form.label}
        hint={copy.discussion.form.hint}
        error={error}
        value={draft?.body ?? ''}
        maxLength={COMMENT_BODY_MAX_LENGTH}
        rows={4}
      />
      <div className="flex items-start gap-sm">
        <input
          id="comment-named-entity"
          name="containsNamedEntity"
          type="checkbox"
          defaultChecked={draft?.containsNamedEntity ?? false}
          aria-describedby="comment-named-entity-hint"
          className={`mt-xs size-icon rounded-sm border-border ${focusRingClasses}`}
        />
        <div className="flex flex-col gap-xs">
          <label htmlFor="comment-named-entity" className="text-body text-text-primary">
            {copy.discussion.form.namedEntityLabel}
          </label>
          <p id="comment-named-entity-hint" className="text-small text-text-secondary">
            {copy.discussion.form.namedEntityHint}
          </p>
        </div>
      </div>
      <Button type="submit" variant="secondary" className="w-fit">
        {copy.discussion.form.submit}
      </Button>
    </form>
  );
}

/** The report form: one item, a reason and the legal reviewer (`C-022`). */
function ReportForm({
  copy,
  messages,
  reference,
  action,
  idempotencyKey,
  submissionId,
  commentId,
  draft,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly messages: Messages;
  readonly reference: string;
  readonly action: DetailActions['reportContent'];
  readonly idempotencyKey: string;
  readonly submissionId: string | null;
  readonly commentId: string | null;
  readonly draft: EchoReading | null;
}): ReactNode {
  const id = `report-${commentId ?? 'submission'}`;
  const error = fieldReasonMessage(messages, draft?.fieldError ?? null);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="reference" value={reference} readOnly />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} readOnly />
      {submissionId === null ? null : (
        <input type="hidden" name="submissionId" value={submissionId} readOnly />
      )}
      {commentId === null ? null : (
        <input type="hidden" name="commentId" value={commentId} readOnly />
      )}
      <LabelledTextArea
        id={id}
        name="reason"
        label={copy.discussion.report.reasonLabel}
        hint={copy.discussion.report.reasonHint}
        error={error}
        value={draft?.body ?? ''}
        maxLength={LEGAL_REASON_MAX_LENGTH}
        rows={3}
      />
      <Button type="submit" variant="outline" className="w-fit">
        {copy.discussion.report.submit}
      </Button>
    </form>
  );
}

/** The appeal form: the author's reason, sent to the external reviewer (`C-021`). */
function AppealForm({
  copy,
  messages,
  reference,
  action,
  idempotencyKey,
  commentId,
  draft,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly messages: Messages;
  readonly reference: string;
  readonly action: DetailActions['appealRemoval'];
  readonly idempotencyKey: string;
  readonly commentId: string;
  readonly draft: EchoReading | null;
}): ReactNode {
  const id = `appeal-${commentId}`;
  const error = fieldReasonMessage(messages, draft?.fieldError ?? null);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="reference" value={reference} readOnly />
      <input type="hidden" name="commentId" value={commentId} readOnly />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} readOnly />
      <LabelledTextArea
        id={id}
        name="reason"
        label={copy.discussion.appeal.reasonLabel}
        hint={copy.discussion.appeal.reasonHint}
        error={error}
        value={draft?.body ?? ''}
        maxLength={APPEAL_REASON_MAX_LENGTH}
        rows={3}
      />
      <Button type="submit" variant="outline" className="w-fit">
        {copy.discussion.appeal.submit}
      </Button>
    </form>
  );
}

/** The removal notice: the rule applied, the moderator's reason and the appeal route (`C-073`). */
function RemovalNotice({
  copy,
  messages,
  removal,
  reference,
  commentId,
  action,
  idempotencyKey,
  draft,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly messages: Messages;
  readonly removal: RemovalView;
  readonly reference: string;
  readonly commentId: string;
  readonly action: DetailActions['appealRemoval'];
  readonly idempotencyKey: string;
  readonly draft: EchoReading | null;
}): ReactNode {
  const rule =
    removal.code === null || removal.text === null
      ? copy.discussion.removal.noRule
      : interpolate(copy.discussion.removal.rule, {
          code: removal.code,
          text: removal.text,
        });
  return (
    <Notice tone="warning" role="status" title={copy.discussion.removal.heading}>
      <p>{rule}</p>
      <p className="mt-xs">
        {interpolate(copy.discussion.removal.reason, { reason: removal.reason })}
      </p>
      <Disclosure title={copy.discussion.appeal.control} className="mt-sm border-0 p-0">
        <p className="mb-sm text-small">{copy.discussion.appeal.hint}</p>
        <AppealForm
          copy={copy}
          messages={messages}
          reference={reference}
          action={action}
          idempotencyKey={idempotencyKey}
          commentId={commentId}
          draft={draft}
        />
      </Disclosure>
    </Notice>
  );
}

/** One comment: its body, its state and the controls the viewer may use. */
function CommentItem({
  copy,
  messages,
  comment,
  reference,
  signedIn,
  actions,
  idempotency,
  echo,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly messages: Messages;
  readonly comment: CommentView;
  readonly reference: string;
  readonly signedIn: boolean;
  readonly actions: DetailActions;
  readonly idempotency: DetailIdempotency;
  readonly echo: EchoReading | null;
}): ReactNode {
  const appealKey = idempotency.appeal.get(comment.id);
  const reportKey = idempotency.report.get(comment.id);
  return (
    <li className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md">
      <p className="whitespace-pre-line text-body text-text-primary">{comment.body}</p>
      <p className="text-caption text-text-secondary">{comment.byline}</p>
      {comment.note === null ? null : (
        <p className="text-small text-text-secondary">{comment.note}</p>
      )}
      {comment.removal === null ? null : (
        <RemovalNotice
          copy={copy}
          messages={messages}
          removal={comment.removal}
          reference={reference}
          commentId={comment.id}
          action={actions.appealRemoval}
          idempotencyKey={appealKey ?? ''}
          draft={draftFor(echo, 'appeal', comment.id)}
        />
      )}
      {comment.withdrawable ? (
        <form action={actions.withdrawComment} className="flex flex-col gap-xs">
          <input type="hidden" name="reference" value={reference} readOnly />
          <input type="hidden" name="commentId" value={comment.id} readOnly />
          <input
            type="hidden"
            name="idempotencyKey"
            value={idempotency.withdrawComment.get(comment.id) ?? ''}
            readOnly
          />
          <Button type="submit" variant="ghost" className="w-fit">
            {copy.discussion.withdraw.control}
          </Button>
          <p className="text-small text-text-secondary">{copy.discussion.withdraw.hint}</p>
        </form>
      ) : null}
      {comment.reportable && signedIn && reportKey !== undefined ? (
        <Disclosure title={copy.discussion.report.commentControl} className="border-0 p-0">
          <ReportForm
            copy={copy}
            messages={messages}
            reference={reference}
            action={actions.reportContent}
            idempotencyKey={reportKey}
            submissionId={null}
            commentId={comment.id}
            draft={draftFor(echo, 'report', comment.id)}
          />
        </Disclosure>
      ) : null}
    </li>
  );
}

/** The discussion: the reply, the list, its states and the report control. */
function Discussion({
  copy,
  messages,
  view,
  reference,
  submissionId,
  signedIn,
  actions,
  idempotency,
  echo,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly messages: Messages;
  readonly view: DetailView;
  readonly reference: string;
  readonly submissionId: string;
  readonly signedIn: boolean;
  readonly actions: DetailActions;
  readonly idempotency: DetailIdempotency;
  readonly echo: EchoReading | null;
}): ReactNode {
  const open = !view.discussion.locked && !view.withdrawn;
  return (
    <section aria-labelledby="discussion-heading" className="flex flex-col gap-lg">
      <div className="flex flex-col gap-xs">
        <h2 id="discussion-heading" className="font-display text-h2 text-text-primary">
          {copy.discussion.heading}
        </h2>
        <p className="max-w-prose text-body text-text-secondary">{copy.discussion.intro}</p>
      </div>

      {view.discussion.locked ? (
        <Notice tone="neutral" role="status">
          {copy.discussion.locked}
        </Notice>
      ) : null}

      {view.discussion.relationFailed ? (
        <Notice tone="info" role="status">
          {copy.discussion.relationFailed}
        </Notice>
      ) : null}

      {open && signedIn ? (
        <CommentForm
          copy={copy}
          messages={messages}
          reference={reference}
          action={actions.postComment}
          idempotencyKey={idempotency.comment}
          draft={draftFor(echo, 'comment', null)}
        />
      ) : null}

      {open && !signedIn ? (
        <SignInGate
          copy={copy}
          message={copy.signIn.discussion}
          returnPath={`/s/${reference}`}
        />
      ) : null}

      {view.discussion.empty ? (
        <p className="max-w-prose text-body text-text-secondary">{copy.discussion.empty}</p>
      ) : (
        <ol className="flex flex-col gap-md">
          {view.discussion.comments.map((comment) => (
            <CommentItem
              key={comment.id}
              copy={copy}
              messages={messages}
              comment={comment}
              reference={reference}
              signedIn={signedIn}
              actions={actions}
              idempotency={idempotency}
              echo={echo}
            />
          ))}
        </ol>
      )}

      {view.discussion.moreHref === null ? null : (
        <a
          href={view.discussion.moreHref}
          className={`inline-flex min-h-button w-fit items-center underline underline-offset-2 text-primary-500 ${focusRingClasses}`}
        >
          {copy.discussion.more}
        </a>
      )}

      {signedIn ? (
        <Disclosure title={copy.discussion.report.submissionControl} className="border-0 p-0">
          <p className="mb-sm text-small">{copy.discussion.report.hint}</p>
          <ReportForm
            copy={copy}
            messages={messages}
            reference={reference}
            action={actions.reportContent}
            idempotencyKey={idempotency.reportSubmission}
            submissionId={submissionId}
            commentId={null}
            draft={draftFor(echo, 'report', null)}
          />
        </Disclosure>
      ) : null}
    </section>
  );
}

/** The backing summary and the one control the viewer may use. */
function BackingSection({
  copy,
  view,
  backing,
  signedIn,
  wardResolved,
  viewer,
  actions,
  idempotency,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly view: DetailView;
  readonly backing: BackingView;
  readonly signedIn: boolean;
  readonly wardResolved: boolean;
  readonly viewer: SubmissionDetailScreenProps['viewer'];
  readonly actions: DetailActions;
  readonly idempotency: DetailIdempotency;
}): ReactNode {
  const returnPath = `/s/${view.reference}`;
  const backingState = viewer?.backing ?? null;
  return (
    <section aria-labelledby="backing-heading" className="flex flex-col gap-md">
      <h2 id="backing-heading" className="font-display text-h2 text-text-primary">
        {copy.backing.heading}
      </h2>
      {backing.underReview ? (
        // `C-017`: the public count is held, not published, while the anomaly case is open.
        <Notice tone="warning" role="status" title={copy.backing.underReviewLabel}>
          {copy.backing.underReview}
        </Notice>
      ) : (
        <>
          <p className="text-body-strong text-text-primary">{backing.countLine}</p>
          {backing.wardLine === null ? null : (
            <p className="text-body text-text-secondary">{backing.wardLine}</p>
          )}
          {backing.checkedLine === null ? null : (
            <p className="text-body text-text-secondary">{backing.checkedLine}</p>
          )}
          {backing.spread.length === 0 ? null : (
            <div className="flex flex-col gap-xs">
              <h3 className="text-h3 text-text-primary">{copy.backing.spreadHeading}</h3>
              <ul className="flex flex-wrap gap-x-lg gap-y-xs">
                {backing.spread.map((row) => (
                  <li key={row.wardId} className="text-small text-text-secondary">
                    {row.line}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {view.withdrawn ? (
        <p className="max-w-prose text-body text-text-secondary">{copy.backing.withdrawnNote}</p>
      ) : signedIn && viewer?.isAuthor === true ? (
        <p className="max-w-prose text-body text-text-secondary">{copy.backing.authorNote}</p>
      ) : !signedIn ? (
        <SignInGate copy={copy} message={copy.signIn.backThis} returnPath={returnPath} />
      ) : !wardResolved ? (
        <Notice
          tone="warning"
          action={
            <a
              href="/join/ward"
              className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.backing.wardResolve}
            </a>
          }
        >
          {copy.backing.wardNote}
        </Notice>
      ) : backingState === 'active' ? (
        <form action={actions.unback} className="flex flex-col gap-xs">
          <input type="hidden" name="reference" value={view.reference} readOnly />
          <input type="hidden" name="idempotencyKey" value={idempotency.unback} readOnly />
          <Button type="submit" variant="outline" className="w-fit">
            {copy.backing.withdraw}
          </Button>
          <p className="text-small text-text-secondary">{copy.backing.backedNote}</p>
        </form>
      ) : (
        <form action={actions.back} className="flex flex-col gap-xs">
          <input type="hidden" name="reference" value={view.reference} readOnly />
          <input type="hidden" name="idempotencyKey" value={idempotency.back} readOnly />
          <Button type="submit" variant="primary" className="w-fit">
            {copy.backing.back}
          </Button>
        </form>
      )}
    </section>
  );
}

/** The screen. */
export function SubmissionDetailScreen({
  messages,
  view,
  actions,
  notice,
  signedIn,
  wardResolved,
  viewer,
  idempotency,
  echo,
}: SubmissionDetailScreenProps): ReactNode {
  const copy = messages.submissionDetail;

  return (
    <article className="mx-auto flex w-full max-w-6xl flex-col gap-2xl px-lg py-2xl">
      <div className="flex max-w-3xl flex-col gap-2xl">
        <header className="flex flex-col gap-sm">
          <div className="flex flex-wrap items-center gap-sm">
            <img
              src={PILLAR_ICONS[view.pillar]}
              alt=""
              aria-hidden="true"
              className="size-icon shrink-0"
            />
            <span className="text-small text-text-secondary">{view.pillarLabel}</span>
            <StatusBadge status={view.status} />
          </div>
          <h1 className="max-w-prose whitespace-pre-line font-display text-h2 text-text-primary">
            {view.heading}
          </h1>
          <p className="text-small text-text-secondary">
            <span className="text-body-strong">{copy.referenceLabel}</span>{' '}
            <span className="whitespace-nowrap">{view.reference}</span>
          </p>
          <p className="text-body text-text-secondary">{view.byline}</p>
          <dl className="grid gap-md tablet:grid-cols-2">
            <MetaRow label={copy.wardLabel}>
              {view.wardName === null ? (
                <span>{copy.wardUnresolved}</span>
              ) : (
                <span className="flex flex-col">
                  <span>{view.wardName}</span>
                  {view.wardLocalGovernmentArea === null ? null : (
                    <span className="text-small text-text-secondary">
                      {view.wardLocalGovernmentArea}
                    </span>
                  )}
                </span>
              )}
            </MetaRow>
            {view.costBand === null ? null : (
              <MetaRow label={copy.costBandLabel}>{view.costBand}</MetaRow>
            )}
            {view.responsibleAuthority === null ? null : (
              <MetaRow label={copy.authorityLabel}>{view.responsibleAuthority}</MetaRow>
            )}
          </dl>
        </header>

        <MediaGallery
          copy={copy}
          items={view.media}
          reference={view.reference}
          submissionId={view.submissionId}
          signedIn={signedIn}
          reportAction={actions.reportContent}
          reportKeys={Object.fromEntries(idempotency.reportMedia)}
        />

        {notice === null ? null : <OutcomeNotice notice={notice} />}

        {view.withheld ? (
          <Notice tone="warning" role="status">
            <p>{copy.withheld.body}</p>
            {view.legalNote === null ? null : (
              <div className="mt-sm flex flex-col gap-xs">
                <p className="text-body-strong">{copy.withheld.noteLabel}</p>
                <p>{view.legalNote}</p>
              </div>
            )}
            <p className="mt-sm text-small">{copy.withheld.backable}</p>
          </Notice>
        ) : null}

        {view.outOfArea ? (
          <Notice tone="info" role="status" title={copy.outOfArea.heading}>
            {copy.outOfArea.body}
          </Notice>
        ) : null}

        {view.withdrawn ? (
          <Notice tone="neutral" role="status" title={copy.withdrawn.heading}>
            <p>{copy.withdrawn.body}</p>
            {view.withdrawnDate === null ? null : (
              <p className="mt-xs text-small">
                {interpolate(copy.withdrawn.on, { date: view.withdrawnDate })}
              </p>
            )}
          </Notice>
        ) : null}

        {view.overdue ? (
          <Notice
            tone="warning"
            role="status"
            title={copy.awaiting.overdueLabel}
            action={
              <a
                href="/declined"
                className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
              >
                {copy.awaiting.ledger}
              </a>
            }
          >
            {copy.awaiting.overdueBody}
          </Notice>
        ) : view.dueDate !== null && view.decision === null ? (
          <section aria-labelledby="awaiting-heading" className="flex flex-col gap-xs">
            <h2 id="awaiting-heading" className="font-display text-h2 text-text-primary">
              {copy.status.awaiting}
            </h2>
            <p className="max-w-prose text-body text-text-secondary">{copy.awaiting.body}</p>
            <p className="max-w-prose text-body text-text-primary">
              {interpolate(copy.awaiting.due, { date: view.dueDate })}
            </p>
          </section>
        ) : null}

        {view.decision === null ? null : (
          <section aria-labelledby="decision-heading" className="flex flex-col gap-md">
            <h2 id="decision-heading" className="font-display text-h2 text-text-primary">
              {copy.decision.heading}
            </h2>
            <DecisionReasonBlock
              decision={view.decision.title}
              signatory={view.decision.signatory}
              reason={
                <>
                  <p className="whitespace-pre-line">{view.decision.reason}</p>
                  {view.decision.note === null ? null : (
                    <p className="mt-sm text-body text-text-secondary">{view.decision.note}</p>
                  )}
                </>
              }
            />
          </section>
        )}

        {view.superseded.length === 0 ? null : (
          <section aria-labelledby="superseded-heading" className="flex flex-col gap-md">
            <h2 id="superseded-heading" className="font-display text-h2 text-text-secondary">
              {copy.decision.superseded}
            </h2>
            <ul className="flex flex-col gap-sm">
              {view.superseded.map((decision, index) => (
                <li key={`${decision.signatory}-${index}`}>
                  <DecisionReasonBlock
                    decision={decision.title}
                    signatory={decision.signatory}
                    reason={
                      <>
                        <p className="whitespace-pre-line">{decision.reason}</p>
                        {decision.note === null ? null : (
                          <p className="mt-sm text-body text-text-secondary">{decision.note}</p>
                        )}
                      </>
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
        )}

        {view.commitment === null ? null : (
          <section aria-labelledby="commitment-heading" className="flex flex-col gap-md">
            <h2 id="commitment-heading" className="font-display text-h2 text-text-primary">
              {copy.commitment.heading}
            </h2>
            <ul className="flex flex-col gap-sm">
              <CommitmentRow
                href={view.commitment.href}
                reference={view.commitment.reference}
                pillarLabel={view.commitment.pillarLabel}
                detail={
                  <>
                    <span className="block">{view.commitment.owner}</span>
                    <span className="block">{view.commitment.costBand}</span>
                    <span className="block">{view.commitment.target}</span>
                  </>
                }
                flag={view.commitment.flag}
                status={{
                  statusKey: view.commitment.statusKey,
                  word: view.commitment.statusWord,
                }}
              />
            </ul>
            <a
              href="/commitments"
              className={`inline-flex min-h-button w-fit items-center underline underline-offset-2 text-primary-500 ${focusRingClasses}`}
            >
              {copy.commitment.register}
            </a>
          </section>
        )}

        <BackingSection
          copy={copy}
          view={view}
          backing={view.backing}
          signedIn={signedIn}
          wardResolved={wardResolved}
          viewer={viewer}
          actions={actions}
          idempotency={idempotency}
        />

        {signedIn && viewer?.isAuthor === true && !view.withdrawn ? (
          <section aria-labelledby="withdraw-heading" className="flex flex-col gap-sm">
            <h2 id="withdraw-heading" className="font-display text-h2 text-text-primary">
              {copy.withdrawSubmission.heading}
            </h2>
            <p className="max-w-prose text-body text-text-secondary">
              {copy.withdrawSubmission.body}
            </p>
            <form action={actions.withdrawSubmission} className="flex flex-col gap-xs">
              <input type="hidden" name="reference" value={view.reference} readOnly />
              <input type="hidden" name="idempotencyKey" value={idempotency.withdraw} readOnly />
              <Button type="submit" variant="destructive" className="w-fit">
                {copy.withdrawSubmission.submit}
              </Button>
              <p className="text-small text-text-secondary">{copy.withdrawSubmission.hint}</p>
            </form>
          </section>
        ) : null}

        <Discussion
          copy={copy}
          messages={messages}
          view={view}
          reference={view.reference}
          submissionId={view.submissionId}
          signedIn={signedIn}
          actions={actions}
          idempotency={idempotency}
          echo={echo}
        />
      </div>
    </article>
  );
}
