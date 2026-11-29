/**
 * Decision Composer - `docs/OyoDigitalParliament/screens/16-decision-composer.md`, wired to `C-041`,
 * `C-043` and `C-044`.
 *
 * The page reads one submission, its live decision and commitment, and the reservation on the case.
 * It then renders the composer in the mode the record is in: a first answer, a revision with the
 * earlier version named, a colleague's live reservation with no publish action, or the caller's own
 * reservation with its release control. A submission held for legal review, withdrawn, outside the
 * state or already gone never reaches the form.
 *
 * The signatory is the signed-in staff member and is stored with the decision by the action, not by
 * the form. Every write re-resolves the session and the role at its own boundary.
 */
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Button, Notice, focusRingClasses } from '@odp/ui';
import { isSubmissionReference } from '@odp/domain';
import { getMessages } from '../../../../../../messages';
import { resolveLocale } from '../../../../../../lib/i18n/locale';
import { readStaffAccess } from '../../../../../../lib/staff-session/session';
import {
  buildComposerView,
  composerBlockedState,
  formatComposerReservation,
} from '../../_lib/composer-view';
import { asAtNow, getDecisionRuntime } from '../../_lib/runtime';
import { publishDecisionAction, releaseReservationAction, reviseDecisionAction } from './actions';
import { ComposerForm } from './_shared/composer-form';

/** Fills a one-placeholder sentence from the catalogue. */
function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return Object.entries(values).reduce(
    (sentence, [key, value]) => sentence.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

/** Reads one query value as a single string, or `undefined`. */
function queryValue(
  query: Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string | undefined {
  const value = query[name];
  return typeof value === 'string' ? value : undefined;
}

interface ComposerPageProps {
  readonly params: Promise<{ readonly reference: string }>;
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}

export async function generateMetadata({ params }: ComposerPageProps): Promise<Metadata> {
  const { reference } = await params;
  const locale = await resolveLocale();
  const copy = getMessages(locale).staff.composer;
  return {
    title: isSubmissionReference(reference)
      ? fill(copy.heading, { reference })
      : copy.title,
  };
}

/** The heading row every state of the screen carries. */
function ComposerHeading({ title, body }: { readonly title: string; readonly body?: string }) {
  return (
    <div className="flex flex-col gap-xs">
      <h1 className="font-display text-display text-text-primary">{title}</h1>
      {body === undefined ? null : (
        <p className="max-w-prose text-body text-text-secondary">{body}</p>
      )}
    </div>
  );
}

export default async function DecisionComposerPage({ params, searchParams }: ComposerPageProps) {
  const { reference } = await params;
  if (!isSubmissionReference(reference)) notFound();

  const access = await readStaffAccess();
  if (access.kind === 'signed_out') redirect('/staff/sign-in?ended=1');
  if (access.kind === 'challenge') redirect('/staff/2fa');

  const locale = await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.staff.composer;
  const queueCopy = messages.staff.queue;

  const backHref = '/admin/queue';

  if (access.kind === 'degraded') {
    return (
      <div className="flex flex-col gap-md">
        <ComposerHeading title={copy.title} />
        <Notice role="alert" tone="error" title={copy.errorHeading}>
          {copy.degraded}
        </Notice>
        <a
          href={backHref}
          className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
        >
          {copy.backToQueue}
        </a>
      </div>
    );
  }

  if (access.staff.role !== 'response_staff') {
    return (
      <div className="flex flex-col gap-md">
        <ComposerHeading title={fill(copy.heading, { reference })} />
        <Notice role="status" tone="info">
          {copy.noPermission}
        </Notice>
        <a
          href={backHref}
          className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
        >
          {copy.backToQueue}
        </a>
      </div>
    );
  }

  const runtime = await getDecisionRuntime();
  const submission = await runtime.submissions.findByReference(reference);
  if (submission === null) {
    return (
      <div className="flex flex-col gap-md">
        <ComposerHeading title={copy.notFoundHeading} body={copy.notFoundBody} />
        <a
          href={backHref}
          className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
        >
          {copy.backToQueue}
        </a>
      </div>
    );
  }

  const blocked = composerBlockedState(submission.status);
  if (blocked !== null) {
    const heading =
      blocked === 'withheld'
        ? copy.withheldHeading
        : blocked === 'withdrawn'
          ? copy.withdrawnHeading
          : copy.outOfAreaHeading;
    const body =
      blocked === 'withheld'
        ? copy.withheldBody
        : blocked === 'withdrawn'
          ? copy.withdrawnBody
          : copy.outOfAreaBody;
    return (
      <div className="flex flex-col gap-md">
        <ComposerHeading title={heading} body={body} />
        <a
          href={backHref}
          className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
        >
          {copy.backToQueue}
        </a>
      </div>
    );
  }

  const at = asAtNow(runtime);
  const [decision, commitment, holder, draft, tally, ward] = await Promise.all([
    runtime.decisions.findLive(submission.id),
    runtime.decisions.findForSubmission(submission.id),
    runtime.decisions.findLiveForSubmission({ submissionId: submission.id, at }),
    runtime.decisions.findLiveForStaff({
      submissionId: submission.id,
      staffId: access.staff.id,
      at,
    }),
    runtime.backing.tally(submission.id).catch(() => null),
    submission.wardId === undefined
      ? Promise.resolve(null)
      : runtime.wards.getById(submission.wardId).catch(() => null),
  ]);

  const view = buildComposerView({
    copy,
    queueCopy,
    locale,
    submission,
    wardName: ward?.name ?? null,
    backingCount: tally?.backingCount ?? 0,
    checkedBackingCount: tally?.checkedBackingCount ?? 0,
    decision,
    commitment,
    holder,
    draft,
    viewerStaffId: access.staff.id,
    idempotencyKey: randomUUID(),
  });

  const query = await searchParams;
  const saved = queryValue(query, 'saved');
  const released = queryValue(query, 'released');
  const reservation = queryValue(query, 'reservation');

  const holderIsAnother = view.reservation?.heldByAnother === true;

  return (
    <div className="flex flex-col gap-xl">
      <ComposerHeading
        title={fill(copy.heading, { reference })}
        body={copy.intro}
      />
      <p className="text-small text-text-secondary">
        {fill(copy.signatory, { name: access.staff.fullName })}
      </p>

      {saved === undefined ? null : (
        <Notice role="status" tone="success">
          {copy.savedNotice}
        </Notice>
      )}
      {released === undefined ? null : (
        <Notice role="status" tone="success">
          {copy.releasedNotice}
        </Notice>
      )}
      {reservation === 'expired' ? (
        <Notice role="status" tone="info">
          {copy.expiredNotice}
        </Notice>
      ) : null}
      {reservation === 'error' ? (
        <Notice role="alert" tone="error">
          {copy.degraded}
        </Notice>
      ) : null}
      {reservation === 'forbidden' ? (
        <Notice role="alert" tone="error">
          {copy.noPermission}
        </Notice>
      ) : null}

      {holderIsAnother && view.reservation !== null ? (
        <>
          <Notice role="status" tone="info">
            {fill(copy.draftHeld, {
              name: view.reservation.holderName,
              time: view.reservation.reservedUntilText,
            })}
          </Notice>
          <section aria-labelledby="locked-submission-heading" className="flex flex-col gap-sm">
            <h2 id="locked-submission-heading" className="font-display text-h2 text-text-primary">
              {copy.submissionHeading}
            </h2>
            <p className="whitespace-pre-line text-body text-text-primary">
              {view.submission.body}
            </p>
            <dl className="grid gap-sm text-small tablet:grid-cols-2">
              <div>
                <dt className="text-text-secondary">{copy.wardLabel}</dt>
                <dd className="text-text-primary">{view.submission.wardName ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-text-secondary">{copy.submittedLabel}</dt>
                <dd className="text-text-primary">{view.submission.submittedText}</dd>
              </div>
              <div>
                <dt className="text-text-secondary">{copy.dueLabel}</dt>
                <dd className="text-text-primary">{view.submission.dueText}</dd>
              </div>
              <div>
                <dt className="text-text-secondary">{copy.backingLabel}</dt>
                <dd className="text-text-primary">{view.submission.backingText}</dd>
              </div>
            </dl>
          </section>
          <a
            href={backHref}
            className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
          >
            {copy.backToQueue}
          </a>
        </>
      ) : (
        <>
          {holder !== null && !holderIsAnother ? (
            <div className="flex flex-wrap items-center gap-md rounded-md border border-border bg-surface p-md">
              <p className="text-small text-text-primary">
                {fill(copy.draftHeldByYou, {
                  time: formatComposerReservation(locale, holder.reservedUntil),
                })}
              </p>
              <form action={releaseReservationAction}>
                <input type="hidden" name="decisionDraftId" value={holder.draftId} />
                <input type="hidden" name="reference" value={reference} />
                <Button type="submit" variant="outline">
                  {copy.release}
                </Button>
              </form>
            </div>
          ) : null}

          <ComposerForm
            copy={copy}
            locale={locale}
            reference={reference}
            view={view}
            action={decision === null ? publishDecisionAction : reviseDecisionAction}
            initialState={{ status: 'idle', values: view.initialValues }}
            supersedesDecisionId={decision?.id ?? null}
            cancelHref={`/admin/queue/${reference}/decide`}
          />
        </>
      )}
    </div>
  );
}
