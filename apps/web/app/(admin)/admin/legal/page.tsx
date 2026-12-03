/**
 * Legal Review — `docs/OyoDigitalParliament/screens/18-legal-review.md`, wired to `C-053` and `C-054`.
 *
 * The legal reviewer clears, withholds, takes down or restores a submission or comment held for legal
 * exposure, with a note the record keeps. The screen's visual focus is the held text beside the reason
 * the case was raised, because a takedown without a recorded reason is the failure this screen exists
 * to prevent; the selected case's two panels lead the page and every other element is quieter.
 *
 * The queue filters by review state, so the reviewer can reopen a withheld or taken-down case and
 * restore it with a reason; the decision the action just recorded decides whether the panel reads as
 * cleared, withheld, taken down or restored, because `C-053`'s row carries the latest status only.
 *
 * No member object reaches this page: the projection carries the held text, the reason it was raised
 * and the requester's display name. The personal-data notice says so at every state, including a
 * failure.
 */
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Notice, focusRingClasses } from '@odp/ui';
import type { LegalCaller, LegalReviewStatus } from '@odp/domain';
import { getMessages } from '../../../../messages';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { interpolate } from '../../../../lib/i18n/format';
import { newCorrelationId } from '../../../../lib/logging';
import { readStaffAccess } from '../../../../lib/staff-session/session';
import { decideLegalReviewAction, type LegalDecisionState } from './actions';
import { LegalDecisionForm } from './_shared/decision-form';
import { HeldMediaPanel } from './_shared/held-media-panel';
import { buildLegalView } from './_lib/queue-view';
import { readCaseMedia, type LegalMediaView } from './_lib/media';
import { getLegalRuntime, readLegalQueuePage } from './_lib/runtime';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolveLocale();
  return { title: getMessages(locale).staff.legal.title };
}

interface LegalReviewPageProps {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}

/** The submission identifier a case concerns, or `null` for a comment case. */
function submissionIdOf(queue: { readonly cases: readonly { readonly id: string; readonly submissionId: string | null }[] }, legalReviewId: string): string | null {
  return queue.cases.find((row) => row.id === legalReviewId)?.submissionId ?? null;
}

/** Reads one query value as a single string, or `undefined`. */
function queryValue(
  query: Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string | undefined {
  const value = query[name];
  return typeof value === 'string' ? value : undefined;
}

/** The idle state the decision form starts from. */
function initialDecisionState(legalReviewId: string): LegalDecisionState {
  return {
    status: 'idle',
    values: {
      legalReviewId,
      status: '',
      reasonCategory: '',
      outcomeReason: '',
      publicNote: '',
      deleteMediaUnderLegalDuty: false,
      idempotencyKey: randomUUID(),
    },
  };
}

export default async function LegalReviewPage({ searchParams }: LegalReviewPageProps) {
  const access = await readStaffAccess();
  if (access.kind === 'signed_out') redirect('/staff/sign-in?ended=1');
  if (access.kind === 'challenge') redirect('/staff/2fa');

  const locale = await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.staff.legal;

  if (access.kind === 'degraded') {
    return (
      <div className="flex flex-col gap-md">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice role="alert" tone="error" title={copy.readErrorHeading}>
          {copy.readErrorBody}
        </Notice>
        <a
          href="/admin/legal"
          className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
        >
          {copy.retry}
        </a>
        <p className="text-small text-text-secondary">{copy.personalDataNotice}</p>
      </div>
    );
  }

  if (access.staff.role !== 'legal_reviewer') {
    return (
      <div className="flex flex-col gap-md">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice role="status" tone="info">
          {copy.noPermission}
        </Notice>
        <p className="max-w-prose text-small text-text-secondary">{copy.personalDataNotice}</p>
      </div>
    );
  }

  const query = await searchParams;
  const selectedId = queryValue(query, 'case');
  const statusValue = queryValue(query, 'status');
  const cursor = queryValue(query, 'cursor');
  const decided = queryValue(query, 'decided');

  const runtime = await getLegalRuntime();
  const caller: LegalCaller = {
    kind: 'staff',
    staffId: access.staff.id,
    role: 'legal_reviewer',
    correlationId: newCorrelationId(),
  };

  const read = await readLegalQueuePage(
    runtime,
    caller,
    {
      ...(statusValue === undefined ? {} : { status: statusValue }),
      ...(cursor === undefined ? {} : { cursor }),
    },
    locale,
  );

  if (!read.ok) {
    return (
      <div className="flex flex-col gap-md">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice
          role="alert"
          tone="error"
          title={copy.readErrorHeading}
          action={
            <a
              href="/admin/legal"
              className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.retry}
            </a>
          }
        >
          <p>{copy.readErrorBody}</p>
        </Notice>
        <p className="text-small text-text-secondary">{copy.personalDataNotice}</p>
      </div>
    );
  }

  const activeFilter = (statusValue ?? 'open') as LegalReviewStatus;

  const view = buildLegalView({
    copy,
    locale,
    queue: read.queue,
    asAt: read.asAt,
    activeFilter,
    ...(selectedId === undefined ? {} : { selectedId }),
    ...(decided === undefined ? {} : { decided }),
    caseHref: (legalReviewId) => {
      const params = new URLSearchParams({ status: activeFilter, case: legalReviewId });
      return `/admin/legal?${params.toString()}`;
    },
    nextHref: (nextCursor) => {
      const params = new URLSearchParams({ status: activeFilter, cursor: nextCursor });
      return `/admin/legal?${params.toString()}`;
    },
    filterHref: (status) => `/admin/legal?status=${status}`,
  });

  const selected = view.selected;

  // The held case's media panel (`screens/18`, `C-054`); a comment case carries no media.
  const caseMedia: LegalMediaView =
    selected === null || selected.caseType !== 'submission'
      ? { items: [], scanHeld: false, reportedAttachmentIds: [] }
      : await readCaseMedia(runtime, selected.id, submissionIdOf(read.queue, selected.id));

  return (
    <div className="flex flex-col gap-xl">
      <div className="flex flex-col gap-xs">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <p className="max-w-prose text-body text-text-secondary">{copy.intro}</p>
        <p className="text-small text-text-secondary">{view.asAtText}</p>
        <p className="max-w-prose text-small text-text-secondary">{copy.personalDataNotice}</p>
      </div>

      {view.reviewerUnavailable ? (
        <Notice role="status" tone="warning" title={copy.reviewerUnavailableHeading}>
          {copy.reviewerUnavailableBody}
        </Notice>
      ) : null}

      {/* The count is a supporting fact; the held text beside its reason is the focus. */}
      <section aria-label={copy.countsLabel} className="flex flex-wrap items-stretch gap-md">
        <div className="flex flex-col gap-xs rounded-md border border-border bg-surface px-md py-sm">
          <p className="text-small text-text-secondary">{copy.openCountLabel}</p>
          <p className="font-display text-h3 text-text-primary">{view.openText}</p>
        </div>
      </section>

      <nav aria-label={copy.filterLabel} className="flex flex-wrap items-center gap-md">
        {view.filters.map((filter) => (
          <a
            key={filter.key}
            href={filter.href}
            aria-current={filter.current ? 'true' : undefined}
            className={`inline-flex min-h-button items-center rounded-sm px-sm text-small underline-offset-2 ${
              filter.current
                ? 'font-semibold text-text-primary'
                : 'text-primary-500 underline hover:bg-primary-100'
            } ${focusRingClasses}`}
          >
            {filter.label}
          </a>
        ))}
      </nav>

      {view.empty ? (
        <Notice role="status" tone="info" title={view.activeFilter === 'open' ? copy.empty : copy.emptyFilteredTitle}>
          {view.activeFilter === 'open'
            ? interpolate(copy.emptyDates, { time: view.asAtText })
            : copy.emptyFiltered}
        </Notice>
      ) : (
        <div className="grid gap-xl desktop:grid-cols-5">
          <section aria-labelledby="legal-list-heading" className="desktop:col-span-2">
            <h2 id="legal-list-heading" className="font-display text-h2 text-text-primary">
              {copy.caseListHeading}
            </h2>
            <ul className="mt-sm flex flex-col divide-y divide-border border-y border-border">
              {view.cases.map((entry) => (
                <li key={entry.id} className={entry.id === selected?.id ? 'bg-primary-100' : ''}>
                  <a
                    href={entry.href}
                    aria-current={entry.id === selected?.id ? 'true' : undefined}
                    className={`flex flex-col gap-xs px-sm py-sm hover:bg-primary-100 ${focusRingClasses}`}
                  >
                    <span className="flex flex-wrap items-baseline gap-sm">
                      <span className="text-body-strong text-text-primary">
                        {copy.caseTypes[entry.caseType]}
                      </span>
                      <span className="text-small text-text-secondary">{entry.statusLabel}</span>
                      <span className="text-caption text-text-secondary">{entry.daysOpenText}</span>
                    </span>
                    <span className="text-small text-text-primary">{entry.excerpt}</span>
                    <span className="text-small text-text-secondary">{entry.requestedText}</span>
                  </a>
                </li>
              ))}
            </ul>

            {view.nextHref === null ? null : (
              <div className="mt-md">
                <a
                  href={view.nextHref}
                  className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
                >
                  {copy.next}
                </a>
              </div>
            )}

            <nav aria-label={copy.links} className="mt-md">
              <a
                href="/admin/moderation"
                className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
              >
                {copy.moderationLink}
              </a>
            </nav>
          </section>

          {selected === null ? null : (
            <section
              aria-labelledby="legal-case-heading"
              className="flex flex-col gap-lg desktop:col-span-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-sm">
                <h2 id="legal-case-heading" className="font-display text-h2 text-text-primary">
                  {copy.caseHeading}
                </h2>
                <p className="text-small text-text-secondary">
                  {copy.statusLabel}: {selected.statusLabel}
                </p>
                <p className="text-small text-text-secondary">{selected.daysOpenText}</p>
              </div>

              {/* The screen's declared focus: the held text and the reason it was raised, side by side. */}
              <div className="grid gap-lg tablet:grid-cols-2">
                <section
                  aria-labelledby="held-text-heading"
                  className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md"
                >
                  <h3 id="held-text-heading" className="text-body-strong text-text-primary">
                    {copy.textPanelHeading}
                  </h3>
                  <p className="whitespace-pre-line text-body text-text-primary">
                    {selected.heldText}
                  </p>
                </section>

                <section
                  aria-labelledby="legal-reason-panel-heading"
                  className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md"
                >
                  <h3
                    id="legal-reason-panel-heading"
                    className="text-body-strong text-text-primary"
                  >
                    {copy.reasonPanelHeading}
                  </h3>
                  <p className="whitespace-pre-line text-body text-text-primary">
                    {selected.reason}
                  </p>
                  <dl className="mt-xs grid gap-xs border-t border-border pt-sm text-small">
                    <div>
                      <dt className="text-text-secondary">{copy.requesterLabel}</dt>
                      <dd className="text-text-primary">{selected.requestedByDisplayName}</dd>
                    </div>
                    <div>
                      <dt className="text-text-secondary">{copy.requestedLabel}</dt>
                      <dd className="text-text-primary">{selected.requestedText}</dd>
                    </div>
                  </dl>
                </section>
              </div>

              {selected.caseType === 'submission' ? (
                <HeldMediaPanel copy={copy} media={caseMedia} />
              ) : null}

              {view.stateNotice === null ? null : (
                <Notice
                  role="status"
                  tone={view.stateNotice.tone}
                  title={view.stateNotice.heading}
                >
                  {view.stateNotice.body}
                </Notice>
              )}

              {selected.canDecide ? (
                <section aria-labelledby="legal-decision-heading" className="flex flex-col gap-sm">
                  <h3
                    id="legal-decision-heading"
                    className="font-display text-h3 text-text-primary"
                  >
                    {copy.decisionsHeading}
                  </h3>
                  <LegalDecisionForm
                    copy={copy}
                    action={decideLegalReviewAction}
                    initialState={initialDecisionState(selected.id)}
                    mode="open"
                    caseType={selected.caseType}
                  />
                </section>
              ) : selected.canRestore ? (
                <section aria-labelledby="legal-restore-heading" className="flex flex-col gap-sm">
                  <h3
                    id="legal-restore-heading"
                    className="font-display text-h3 text-text-primary"
                  >
                    {copy.restoreHeading}
                  </h3>
                  <p className="max-w-prose text-small text-text-secondary">{copy.restoreHint}</p>
                  <LegalDecisionForm
                    copy={copy}
                    action={decideLegalReviewAction}
                    initialState={initialDecisionState(selected.id)}
                    mode="restore"
                    caseType={selected.caseType}
                  />
                </section>
              ) : null}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
