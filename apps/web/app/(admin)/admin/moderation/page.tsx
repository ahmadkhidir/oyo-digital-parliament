/**
 * Moderation Log — `docs/OyoDigitalParliament/screens/17-moderation-log.md`, wired to `C-049`, `C-050`,
 * `C-051` and `C-052`.
 *
 * The external reviewer reads every removal, upholds or reverses it, and reassigns a case they cannot
 * decide. A moderator reads only the removals they performed, which is the moderator's own log. The
 * screen's visual focus is the cited rule beside the removed text, so the selected case's two panels
 * lead the page; a removal without a rule is marked invalid and restored automatically, because that is
 * the failure this screen exists to catch.
 *
 * The five-day window is derived from the action's own instant and the domain's constant, never stored;
 * a case past it is shown as late so silence is visible. The appeal queue adds each appeal's decision
 * date and the count already overdue; a refusal there leaves the cases readable and says the timing
 * could not be read rather than guessing it.
 *
 * No member object reaches this page: the projections carry the comment's own text, the cited rule and
 * the staff moderator's display name. The personal-data notice says so at every state, including a
 * failure.
 */
import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Notice, focusRingClasses } from '@odp/ui';
import type { ModerationCaller } from '@odp/domain';
import { getMessages } from '../../../../messages';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { newCorrelationId } from '../../../../lib/logging';
import { readStaffAccess } from '../../../../lib/staff-session/session';
import { decideAppealAction, type ModerationDecisionState } from './actions';
import { ModerationDecisionForm } from './_shared/decision-form';
import { buildModerationView } from './_lib/log-view';
import { asAtNow, getModerationRuntime, readModerationLogPage } from './_lib/runtime';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolveLocale();
  return { title: getMessages(locale).staff.moderation.title };
}

interface ModerationPageProps {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}

/** Reads one query value as a single string, or `undefined`. */
function queryValue(
  query: Readonly<Record<string, string | string[] | undefined>>,
  name: string,
): string | undefined {
  const value = query[name];
  return typeof value === 'string' ? value : undefined;
}

/** Fills a one-placeholder sentence from the catalogue. */
function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return Object.entries(values).reduce(
    (sentence, [key, value]) => sentence.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

/** The sentence a successful decision left behind (the outcome, never the button). */
function decisionNotice(
  copy: ReturnType<typeof getMessages>['staff']['moderation'],
  decided: string | undefined,
): string | null {
  switch (decided) {
    case 'upheld':
      return copy.decidedUpheld;
    case 'reversed':
      return copy.decidedReversed;
    case 'reassigned':
      return copy.decidedReassigned;
    case 'invalid':
      return copy.invalidRestored;
    default:
      return null;
  }
}

/** The idle state the decision form starts from. */
function initialDecisionState(appealId: string): ModerationDecisionState {
  return {
    status: 'idle',
    values: {
      appealId,
      status: '',
      outcomeReason: '',
      assignedReviewerId: '',
      idempotencyKey: randomUUID(),
    },
  };
}

export default async function ModerationLogPage({ searchParams }: ModerationPageProps) {
  const access = await readStaffAccess();
  if (access.kind === 'signed_out') redirect('/staff/sign-in?ended=1');
  if (access.kind === 'challenge') redirect('/staff/2fa');

  const locale = await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.staff.moderation;

  if (access.kind === 'degraded') {
    return (
      <div className="flex flex-col gap-md">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice role="alert" tone="error" title={copy.readErrorHeading}>
          {copy.readErrorBody}
        </Notice>
        <a
          href="/admin/moderation"
          className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
        >
          {copy.retry}
        </a>
      </div>
    );
  }

  if (access.staff.role !== 'moderator' && access.staff.role !== 'external_reviewer') {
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
  const stateValue = queryValue(query, 'state');
  const cursor = queryValue(query, 'cursor');
  const decided = queryValue(query, 'decided');

  const runtime = await getModerationRuntime();
  const caller: ModerationCaller = {
    kind: 'staff',
    staffId: access.staff.id,
    role: access.staff.role,
    correlationId: newCorrelationId(),
  };

  const read = await readModerationLogPage(
    runtime,
    caller,
    {
      ...(selectedId === undefined ? {} : { case: selectedId }),
      ...(stateValue === undefined ? {} : { state: stateValue }),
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
              href="/admin/moderation"
              className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.retry}
            </a>
          }
        >
          <p>{copy.readErrorBody}</p>
          <p className="mt-xs text-small">
            {fill(copy.asAt, {
              time: new Intl.DateTimeFormat(locale, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(new Date(asAtNow(runtime))),
            })}
          </p>
        </Notice>
        <p className="text-small text-text-secondary">{copy.personalDataNotice}</p>
      </div>
    );
  }

  const view = buildModerationView({
    copy,
    locale,
    read,
    viewerStaffId: access.staff.id,
    viewerRole: access.staff.role,
    ...(selectedId === undefined ? {} : { selectedId }),
    showHistory: stateValue === 'all',
    caseHref: (moderationActionId) => {
      const params = new URLSearchParams({ case: moderationActionId });
      if (stateValue !== undefined) params.set('state', stateValue);
      return `/admin/moderation?${params.toString()}`;
    },
    nextHref: (nextCursor) => {
      const params = new URLSearchParams({ cursor: nextCursor });
      if (stateValue !== undefined) params.set('state', stateValue);
      return `/admin/moderation?${params.toString()}`;
    },
    historyHref: '/admin/moderation?state=all',
    openOnlyHref: '/admin/moderation',
  });

  const notice = decisionNotice(copy, decided);
  const selected = view.selected;
  const moderatorReadOnly = access.staff.role === 'moderator';

  return (
    <div className="flex flex-col gap-xl">
      <div className="flex flex-col gap-xs">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <p className="max-w-prose text-body text-text-secondary">{copy.intro}</p>
        <p className="text-small text-text-secondary">{view.asAtText}</p>
        <p className="max-w-prose text-small text-text-secondary">{copy.personalDataNotice}</p>
      </div>

      {notice === null ? null : (
        <Notice role="status" tone="success">
          {notice}
        </Notice>
      )}

      {moderatorReadOnly ? (
        <Notice role="status" tone="info">
          {copy.moderatorReadOnly}
        </Notice>
      ) : null}

      {view.appealWindowUnavailable ? (
        <Notice role="status" tone="warning">
          {copy.appealWindowUnavailable}
        </Notice>
      ) : null}

      {/* The counts are supporting facts; the cited rule beside the removed text is the focus. */}
      <section aria-label={copy.countsLabel} className="flex flex-wrap items-stretch gap-md">
        <div className="flex flex-col gap-xs rounded-md border border-border bg-surface px-md py-sm">
          <p className="text-small text-text-secondary">{copy.openCountLabel}</p>
          <p className="font-display text-h3 text-text-primary">{view.openText}</p>
        </div>
        <div
          className={`flex flex-col gap-xs rounded-md border px-md py-sm ${
            read.cases.pastFiveDaysCount > 0
              ? 'border-warning-300 bg-warning-100 text-warning-900'
              : 'border-border bg-surface text-text-primary'
          }`}
        >
          <p className="text-small">{copy.pastFiveDaysLabel}</p>
          <p className="font-display text-h3">{view.pastFiveDaysText}</p>
        </div>
        {view.appealOverdueText === null ? null : (
          <div className="flex flex-col gap-xs rounded-md border border-warning-300 bg-warning-100 px-md py-sm text-warning-900">
            <p className="text-small">{copy.appealOverdueLabel}</p>
            <p className="font-display text-h3">{view.appealOverdueText}</p>
          </div>
        )}
      </section>

      {view.empty ? (
        <Notice role="status" tone="info" title={copy.empty}>
          {fill(copy.emptyDates, { time: view.asAtText })}
        </Notice>
      ) : (
        <div className="grid gap-xl desktop:grid-cols-5">
          <section aria-labelledby="moderation-list-heading" className="desktop:col-span-2">
            <h2 id="moderation-list-heading" className="font-display text-h2 text-text-primary">
              {view.showHistory ? copy.caseListHeadingHistory : copy.caseListHeading}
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
                        {entry.rule === null ? copy.noRuleCode : entry.rule.code}
                      </span>
                      <span className="text-small text-text-secondary">
                        {entry.reviewStatusLabel}
                      </span>
                      {entry.invalid ? (
                        <span className="text-caption text-error-700">{copy.invalidBadge}</span>
                      ) : null}
                      {entry.reassigned ? (
                        <span className="text-caption text-text-secondary">
                          {copy.reassignedBadge}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-small text-text-primary">{entry.excerpt}</span>
                    <span className="text-small text-text-secondary">{entry.occurredText}</span>
                    {entry.late && entry.lateText !== null ? (
                      <span className="text-caption text-warning-900">{entry.lateText}</span>
                    ) : null}
                  </a>
                </li>
              ))}
            </ul>

            <div className="mt-md flex flex-wrap gap-md">
              <a
                href={view.showHistory ? view.openOnlyHref : view.historyHref}
                className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
              >
                {view.showHistory ? copy.openOnlyLink : copy.historyLink}
              </a>
              {view.nextHref === null ? null : (
                <a
                  href={view.nextHref}
                  className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
                >
                  {copy.next}
                </a>
              )}
            </div>

            <nav aria-label={copy.links} className="mt-md">
              <a
                href="/admin/legal"
                className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
              >
                {copy.legalLink}
              </a>
            </nav>
          </section>

          {selected === null ? null : (
            <section
              aria-labelledby="moderation-case-heading"
              className="flex flex-col gap-lg desktop:col-span-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-sm">
                <h2 id="moderation-case-heading" className="font-display text-h2 text-text-primary">
                  {copy.caseHeading}
                </h2>
                <p className="text-small text-text-secondary">
                  {copy.reviewStatusLabel}: {selected.reviewStatusLabel}
                </p>
              </div>

              {/* The screen's declared focus: the removed text and the cited rule, side by side. */}
              <div className="grid gap-lg tablet:grid-cols-2">
                <section
                  aria-labelledby="removed-text-heading"
                  className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md"
                >
                  <h3 id="removed-text-heading" className="text-body-strong text-text-primary">
                    {copy.textPanelHeading}
                  </h3>
                  <p className="whitespace-pre-line text-body text-text-primary">
                    {selected.removedText}
                  </p>
                </section>

                <section
                  aria-labelledby="cited-rule-heading"
                  className={`flex flex-col gap-sm rounded-md border p-md ${
                    selected.rule === null
                      ? 'border-error-300 bg-error-100 text-error-900'
                      : 'border-border bg-surface text-text-primary'
                  }`}
                >
                  <h3 id="cited-rule-heading" className="text-body-strong">
                    {copy.rulePanelHeading}
                  </h3>
                  {selected.rule === null ? (
                    <>
                      <p className="text-body-strong">{copy.noRuleHeading}</p>
                      <p className="text-body">{copy.noRuleBody}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-caption">{selected.rule.code}</p>
                      <p className="text-body-strong">{selected.rule.title}</p>
                      <p className="whitespace-pre-line text-small">{selected.rule.text}</p>
                    </>
                  )}
                </section>
              </div>

              <dl className="grid gap-sm border-t border-border pt-md text-small tablet:grid-cols-2">
                <div>
                  <dt className="text-text-secondary">{copy.moderatorLabel}</dt>
                  <dd className="text-text-primary">{selected.moderatorName}</dd>
                </div>
                <div>
                  <dt className="text-text-secondary">{copy.occurredLabel}</dt>
                  <dd className="text-text-primary">{selected.occurredText}</dd>
                </div>
                {selected.routingFlagLabel === null ? null : (
                  <div>
                    <dt className="text-text-secondary">{copy.routingFlagLabel}</dt>
                    <dd className="text-text-primary">{selected.routingFlagLabel}</dd>
                  </div>
                )}
                {selected.reviewStatus === 'open' ? (
                  <div>
                    <dt className="text-text-secondary">{copy.deadlineLabel}</dt>
                    <dd className="text-text-primary">{selected.deadlineText}</dd>
                  </div>
                ) : null}
              </dl>

              {selected.late && selected.lateText !== null ? (
                <Notice role="status" tone="warning">
                  {selected.lateText}
                </Notice>
              ) : null}

              {selected.reviewStatus === 'open' && selected.appeal === null ? (
                <Notice role="status" tone="info" title={copy.noAppealHeading}>
                  {copy.noAppealBody}
                </Notice>
              ) : selected.appeal === null ? null : (
                <section
                  aria-labelledby="appeal-heading"
                  className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md"
                >
                  <h3 id="appeal-heading" className="text-body-strong text-text-primary">
                    {copy.appealHeading}
                  </h3>
                  <p className="text-small text-text-secondary">{copy.appealReasonLabel}</p>
                  <p className="whitespace-pre-line text-body text-text-primary">
                    {selected.appeal.reason}
                  </p>
                  <p className="text-small text-text-secondary">
                    {copy.appealStatusLabel}: {selected.appeal.statusLabel}
                  </p>
                  {selected.appeal.deadlineText === null ? null : (
                    <p className="text-small text-text-primary">
                      {fill(copy.appealDeadline, { time: selected.appeal.deadlineText })}
                    </p>
                  )}
                  {selected.appeal.overdue ? (
                    <p className="text-small font-semibold text-warning-900">
                      {copy.appealOverdueNotice}
                    </p>
                  ) : null}
                </section>
              )}

              {selected.reassigned ? (
                <Notice role="status" tone="info" title={copy.reassignedHeading}>
                  {selected.assignedToViewer ? copy.reassignedToYou : copy.reassignedBody}
                </Notice>
              ) : null}

              {selected.reviewStatus === 'reversed' ? (
                <Notice role="status" tone="success" title={copy.reversedHeading}>
                  {copy.reversedBody}
                </Notice>
              ) : null}

              {selected.reviewStatus === 'upheld' ? (
                <Notice role="status" tone="neutral" title={copy.upheldHeading}>
                  {copy.upheldBody}
                </Notice>
              ) : null}

              {selected.canDecide ? (
                <section aria-labelledby="decision-heading" className="flex flex-col gap-sm">
                  <h3 id="decision-heading" className="font-display text-h3 text-text-primary">
                    {copy.decisionsHeading}
                  </h3>
                  <ModerationDecisionForm
                    copy={copy}
                    action={decideAppealAction}
                    initialState={initialDecisionState(selected.appeal?.id ?? '')}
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
