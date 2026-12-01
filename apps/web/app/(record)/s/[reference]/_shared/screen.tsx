/**
 * The Submission Detail screen, in every state (`screens/07-submission-detail.md`).
 *
 * The page owns the session, the record and the viewer's own relation to it; this component renders
 * them and decides nothing. The screen file's order is kept: the submission, its status, the
 * decision (the visual focus), the commitment it created, the backing summary and the discussion.
 *
 * Every sentence arrives from the catalogue. Where a state is carried by a datum - overdue,
 * out of area, withheld, withdrawn, thread locked, no comments - the state renders in place rather
 * than at a route boundary, because only the page can tell them apart.
 */
import type { ReactNode } from 'react';
import type { SubmissionPillar } from '@odp/domain';
import {
  Button,
  CommitmentRow,
  DecisionReasonBlock,
  Notice,
  StatusLabel,
  focusRingClasses,
} from '@odp/ui';
import type { Messages } from '../../../../../messages';
import { interpolate } from '../../../../../lib/i18n/format';
import type { DetailNotice } from '../_lib/outcome';
import type { BackingView, DetailStatus, DetailView } from '../_lib/view';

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

/** The three writes the screen posts. */
export interface DetailActions {
  readonly back: (formData: FormData) => void | Promise<void>;
  readonly unback: (formData: FormData) => void | Promise<void>;
  readonly withdrawSubmission: (formData: FormData) => void | Promise<void>;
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
  readonly idempotency: {
    readonly back: string;
    readonly unback: string;
    readonly withdraw: string;
  };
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

/** The signed-out prompt: the action named, Continue, and a way back to reading. */
function SignInGate({
  copy,
  returnPath,
}: {
  readonly copy: Messages['submissionDetail'];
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
      {copy.signIn.backThis}
    </Notice>
  );
}

/** The comment list, its empty state and its locked state. */
function Discussion({
  copy,
  view,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly view: DetailView;
}): ReactNode {
  return (
    <section aria-labelledby="discussion-heading" className="flex flex-col gap-md">
      <h2 id="discussion-heading" className="font-display text-h2 text-text-primary">
        {copy.discussion.heading}
      </h2>
      {view.discussion.locked ? (
        <Notice tone="neutral" role="status">
          {copy.discussion.locked}
        </Notice>
      ) : null}
      {view.discussion.empty ? (
        <p className="max-w-prose text-body text-text-secondary">{copy.discussion.empty}</p>
      ) : (
        <ol className="flex flex-col gap-md">
          {view.discussion.comments.map((comment) => (
            <li
              key={comment.id}
              className="flex flex-col gap-xs rounded-md border border-border bg-surface p-md"
            >
              <p className="whitespace-pre-line text-body text-text-primary">{comment.body}</p>
              <p className="text-caption text-text-secondary">{comment.byline}</p>
            </li>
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
  readonly idempotency: SubmissionDetailScreenProps['idempotency'];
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
        <SignInGate copy={copy} returnPath={returnPath} />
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

        <Discussion copy={copy} view={view} />
      </div>
    </article>
  );
}
