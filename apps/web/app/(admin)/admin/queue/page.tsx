/**
 * Decision Queue - `docs/OyoDigitalParliament/screens/15-decision-queue.md`, wired to `C-040`.
 *
 * The page puts every published submission that is owed an answer in front of the person who has to
 * answer it, ordered by the deadline that is closest to passing. The overdue count and the rows that
 * carry it are the visual focus, because the queue exists to prevent the failure the platform is least
 * able to explain.
 *
 * The screen states resolve on the server: the read derives the overdue state and the counts, the
 * filter names itself when it matches nothing, a store that cannot answer renders a retry without
 * showing a stale queue as current, and a role without the queue is told what the role would require.
 * A colleague's live reservation is reported by holder and expiry; the draft's content never reaches
 * this screen.
 *
 * The queue opens on `awaiting` — every submission that still owes an answer, overdue first — so a
 * decided submission leaves the list rather than sitting above the work still owed (`C-040`). The
 * history view is `state=all` in the address, chosen by the reader; the screen carries no control of
 * its own for it, because screen 15 declares none.
 *
 * The work is read through the domain boundary rather than this application's own `/api` route
 * (`apps/web/AGENTS.md` Structure). Every row also carries a first answer for the decision composer,
 * and an already-decided row opens the composer in its revision state.
 */
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Notice, focusRingClasses } from '@odp/ui';
import type { DecisionCaller, Ward } from '@odp/domain';
import { getMessages } from '../../../../messages';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { newCorrelationId } from '../../../../lib/logging';
import { readStaffAccess } from '../../../../lib/staff-session/session';
import { buildQueueView } from './_lib/queue-view';
import {
  asAtNow,
  areaQueryValue,
  getDecisionRuntime,
  readQueueArea,
  readQueuePage,
} from './_lib/runtime';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolveLocale();
  return { title: getMessages(locale).staff.queue.title };
}

interface QueuePageProps {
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

/** Groups the ward reference by local government area for the filter's optgroups. */
function groupWards(wards: readonly Ward[]): ReadonlyMap<string, readonly Ward[]> {
  const groups = new Map<string, Ward[]>();
  for (const ward of wards) {
    const existing = groups.get(ward.localGovernmentArea);
    if (existing === undefined) groups.set(ward.localGovernmentArea, [ward]);
    else existing.push(ward);
  }
  return groups;
}

export default async function DecisionQueuePage({ searchParams }: QueuePageProps) {
  const access = await readStaffAccess();
  if (access.kind === 'signed_out') redirect('/staff/sign-in?ended=1');
  if (access.kind === 'challenge') redirect('/staff/2fa');

  const locale = await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.staff.queue;

  if (access.kind === 'degraded') {
    return (
      <div className="flex flex-col gap-md">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice role="alert" tone="error" title={copy.errorHeading}>
          {copy.errorBody}
        </Notice>
        <a
          href="/admin/queue"
          className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
        >
          {copy.retry}
        </a>
      </div>
    );
  }

  if (access.staff.role !== 'response_staff' && access.staff.role !== 'operator') {
    return (
      <div className="flex flex-col gap-md">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice role="status" tone="info">
          {copy.noPermission}
        </Notice>
      </div>
    );
  }

  const query = await searchParams;
  const areaValue = queryValue(query, 'area');
  const area = readQueueArea(areaValue);
  const cursor = queryValue(query, 'cursor');
  const state = queryValue(query, 'state');
  const published = queryValue(query, 'published');

  const runtime = await getDecisionRuntime();
  const asAt = asAtNow(runtime);
  const correlationId = newCorrelationId();
  const caller: DecisionCaller = {
    staffId: access.staff.id,
    role: access.staff.role,
    correlationId,
  };

  let wards: readonly Ward[] = [];
  try {
    wards = await runtime.wards.listForMatching();
  } catch {
    // The filter is a convenience; a reference that cannot answer leaves the queue readable.
  }

  const areaLabel =
    area.kind === 'all'
      ? copy.filterAll
      : area.kind === 'ward'
        ? (wards.find((ward) => ward.id === area.id)?.name ?? area.id)
        : area.name;

  const result = await readQueuePage(
    runtime,
    caller,
    {
      ...(areaValue === undefined ? {} : { area: areaValue }),
      ...(state === undefined ? {} : { state }),
      ...(cursor === undefined ? {} : { cursor }),
    },
    locale,
  );
  if (!result.ok) {
    return (
      <div className="flex flex-col gap-md">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice
          role="alert"
          tone="error"
          title={copy.errorHeading}
          action={
            <a
              href="/admin/queue"
              className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.retry}
            </a>
          }
        >
          <p>{copy.errorBody}</p>
          <p className="mt-xs text-small">{fill(copy.asAt, { time: formatAsAt(locale, asAt) })}</p>
        </Notice>
      </div>
    );
  }

  const view = buildQueueView({
    copy,
    locale,
    result,
    asAt,
    area,
    areaLabel,
    viewerStaffId: access.staff.id,
    nextCursor: result.nextCursor,
    pageHref: (nextCursor) => {
      const params = new URLSearchParams();
      const areaParam = areaQueryValue(area);
      if (areaParam !== undefined) params.set('area', areaParam);
      if (state !== undefined) params.set('state', state);
      params.set('cursor', nextCursor);
      return `/admin/queue?${params.toString()}`;
    },
  });
  const groups = groupWards(wards);

  return (
    <div className="flex flex-col gap-xl">
      <div className="flex flex-col gap-xs">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <p className="max-w-prose text-body text-text-secondary">{copy.intro}</p>
        <p className="text-small text-text-secondary">{view.asAtText}</p>
      </div>

      {published === undefined ? null : (
        <Notice role="status" tone="success">
          {fill(copy.publishedNotice, { reference: published })}
        </Notice>
      )}

      {/* The screen's declared visual focus is the overdue count, so it leads the page as one large
          figure against its short label; the answer rate and the due-today count are supporting
          figures and follow it at the smaller heading size (`screens/15-decision-queue.md`). */}
      <section aria-labelledby="overdue-heading" className="flex flex-col gap-md">
        <div
          className={`flex flex-col gap-xs rounded-md border p-lg ${
            view.overdueCount > 0
              ? 'border-warning-300 bg-warning-100 text-warning-900'
              : 'border-border bg-surface text-text-primary'
          }`}
        >
          <h2 id="overdue-heading" className="font-display text-display">
            {view.overdueText}
          </h2>
          {view.overdueCount > 0 ? (
            <p className="max-w-prose text-small">{copy.overdueNotice}</p>
          ) : null}
        </div>
        <dl className="grid gap-md border-t border-border pt-md tablet:grid-cols-2">
          <div className="flex flex-col gap-xs">
            <dt className="text-small text-text-secondary">{copy.answerRateLabel}</dt>
            {/* The count and period describe the rate, so they stay inside its `<dd>`; a `<p>`
                here would break the definition list (`NFR-044`). */}
            <dd className="text-text-primary">
              <span className="block font-display text-h3">{view.answerRatePercent}</span>
              <span className="block text-small text-text-secondary">{view.answerRateCounts}</span>
              <span className="block text-small text-text-secondary">{view.answerRatePeriod}</span>
            </dd>
          </div>
          <div className="flex flex-col gap-xs">
            <dt className="text-small text-text-secondary">{copy.dueTodayLabel}</dt>
            <dd className="font-display text-h3 text-text-primary">{view.dueTodayText}</dd>
          </div>
        </dl>
      </section>

      <form method="get" action="/admin/queue" className="flex w-full flex-wrap items-end gap-md">
        {/* The ward filter must not silently take a reader out of the history view they chose. */}
        {state === undefined ? null : <input type="hidden" name="state" value={state} />}
        <div className="flex w-full max-w-xs flex-col gap-xs">
          <label htmlFor="queue-area" className="text-small text-text-primary">
            {copy.filterLabel}
          </label>
          <select
            id="queue-area"
            name="area"
            defaultValue={areaValue ?? ''}
            className="min-h-button w-full rounded-md border border-border bg-surface px-sm text-body text-text-primary"
          >
            <option value="">{copy.filterAll}</option>
            {[...groups.entries()].map(([localGovernmentArea, entries]) => (
              <optgroup key={localGovernmentArea} label={localGovernmentArea}>
                <option value={`lga:${localGovernmentArea}`}>
                  {fill(copy.filterGroupAll, { area: localGovernmentArea })}
                </option>
                {entries.map((ward) => (
                  <option key={ward.id} value={`ward:${ward.id}`}>
                    {ward.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <button
          type="submit"
          className={`inline-flex min-h-button items-center rounded-sm border border-border px-md text-small text-text-primary hover:bg-primary-100 ${focusRingClasses}`}
        >
          {copy.filterApply}
        </button>
      </form>

      {access.staff.role === 'operator' ? (
        <Notice role="status" tone="info">
          {copy.readOnlyNote}
        </Notice>
      ) : null}

      {/* Screen 15 declares the moderation log, the legal review queue and the ward review queue as
          this screen's exit points, and each now reaches a shipped route rather than a 404. The ward
          review queue reads a resident's own description and residence, so only response staff are
          offered it; the operator holds no view of that member personal data (`operations.md` least
          privilege). */}
      <nav aria-label={copy.links}>
        <ul className="flex flex-wrap gap-md">
          <li>
            <a
              href="/admin/moderation"
              className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.moderationLink}
            </a>
          </li>
          <li>
            <a
              href="/admin/legal"
              className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.legalLink}
            </a>
          </li>
          {access.staff.role === 'response_staff' ? (
            <li>
              <a
                href="/admin/wards/review"
                className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
              >
                {copy.wardReviewLink}
              </a>
            </li>
          ) : null}
        </ul>
      </nav>

      {view.empty ? (
        <Notice role="status" tone="info">
          {view.filteredEmpty
            ? fill(copy.filteredEmpty, { filter: view.filterLabel })
            : fill(copy.emptyDates, { time: view.asAtText })}
          {view.filteredEmpty ? (
            <span className="mt-xs block">
              <a
                href="/admin/queue"
                className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
              >
                {copy.clearFilter}
              </a>
            </span>
          ) : null}
        </Notice>
      ) : (
        <section aria-labelledby="queue-rows-heading" className="flex flex-col gap-sm">
          <h2 id="queue-rows-heading" className="font-display text-h2 text-text-primary">
            {copy.heading}
          </h2>
          <ul className="flex flex-col divide-y divide-border border-y border-border">
            {view.rows.map((row) => (
              <li
                key={row.reference}
                className={`px-sm py-md ${row.isOverdue ? 'bg-warning-100' : ''}`}
              >
                <article className="flex flex-col gap-sm tablet:flex-row tablet:items-start tablet:justify-between">
                  <div className="flex flex-col gap-xs">
                    <h3 className="text-body-strong text-text-primary">
                      <a
                        href={row.href}
                        className={`rounded-sm text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
                      >
                        {row.reference}
                      </a>
                    </h3>
                    <p className="text-small text-text-secondary">
                      {row.wardName ?? '—'} · {row.submittedText}
                    </p>
                    <p className="text-small text-text-secondary">
                      {copy.dueLabelRow}: {row.dueText}
                    </p>
                  </div>
                  <div className="flex flex-col items-start gap-xs">
                    <p className="text-small text-text-secondary">{row.statusLabel}</p>
                    <p
                      className={`text-small font-semibold ${
                        row.isOverdue ? 'text-warning-900' : 'text-text-primary'
                      }`}
                    >
                      {row.timeLabel}
                    </p>
                    <p className="text-small text-text-secondary">{row.backingText}</p>
                    {row.draftText === null ? null : (
                      <p className="text-small text-text-primary">{row.draftText}</p>
                    )}
                    <a
                      href={row.href}
                      className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
                    >
                      {copy.rowOpen}
                    </a>
                  </div>
                </article>
              </li>
            ))}
          </ul>
        </section>
      )}

      {view.nextHref === null ? null : (
        <p>
          <a
            href={view.nextHref}
            className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
          >
            {copy.next}
          </a>
        </p>
      )}
    </div>
  );
}

/** Formats the as-at instant in the page's locale. */
function formatAsAt(locale: string, instant: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(instant),
  );
}
