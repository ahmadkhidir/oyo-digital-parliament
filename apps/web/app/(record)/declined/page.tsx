/**
 * Public Ledger — `docs/OyoDigitalParliament/screens/09-public-ledger.md`, wired to `C-025` (the
 * public ledger read) and `FEAT-008`.
 *
 * The screen states resolve on the server wherever a datum decides them:
 *
 * - **Loaded** - the totals, the period, the note, the filter, the register link and the rows.
 * - **Empty** - nothing was declined, left past the answer date or withheld. The contract makes an
 *   empty ledger a `200` with zero totals, never a `404`, so the page states the period covered and
 *   the instant it was read rather than failing.
 * - **Partial** - the read refused after a previous page of the same filters had been read: the last
 *   totals render with their own date and an inline error takes the place of the rows, because a
 *   stale total is never shown as current (`C-025`, and `./_lib/degraded.ts`).
 * - **Error** - the read refused and this process holds no earlier answer; the retry re-asks for the
 *   same view.
 *
 * The ledger's Loading state is deliberately not a route `loading.tsx`, for the same reason the
 * register has none: a streamed fallback keeps the rows hidden until scripting swaps it, and this
 * public read must render with scripting disabled. The response is buffered instead.
 *
 * Every row is an in-state submission by construction (out-of-area is excluded inside the read), so
 * the page adds no scope arithmetic of its own; the reconciliation note states the exclusion.
 */
import type { Metadata } from 'next';
import { REPORTING_DEFAULT_LIMIT, type PublicLedgerPage } from '@odp/domain';
import { getMessages, type LaunchLocale } from '../../../messages';
import { resolveLocale } from '../../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../../lib/session/session-cookies';
import { resolveMyRecordSession } from '../me/_lib/runtime';
import {
  ledgerFiguresKey,
  lastRendered,
  type KeptLedgerFigures,
} from '../commitments/_lib/degraded';
import { getRecordRuntime, listWardChoices, readLedger } from '../commitments/_lib/runtime';
import { ledgerHref, ledgerSignature, readLedgerFilters, type SearchQuery } from './_lib/filters';
import { buildLedgerView, type LedgerView } from './_lib/view';
import { PublicLedgerScreen, type LedgerState } from './_shared/screen';

export async function generateMetadata(): Promise<Metadata> {
  const copy = getMessages(await resolveLocale()).ledger;
  return { title: copy.title, description: copy.intro };
}

/** The page-like object a Partial state renders from: the kept totals and no rows. */
function keptPage(figures: KeptLedgerFigures): PublicLedgerPage {
  return {
    totals: figures.totals,
    reconciliationNote: '',
    entries: [],
    nextCursor: null,
    hasMore: false,
  };
}

export default async function PublicLedgerPage({
  searchParams,
}: {
  readonly searchParams: Promise<SearchQuery>;
}) {
  const filters = readLedgerFilters(await searchParams);
  const token = await presentedMemberSessionToken();
  const session = await resolveMyRecordSession(token);
  const locale: LaunchLocale =
    session.kind === 'member' ? session.member.locale : await resolveLocale();
  const messages = getMessages(locale);

  const runtime = await getRecordRuntime();
  const [choices, result] = await Promise.all([
    listWardChoices(runtime).catch(() => ({ ok: false as const })),
    readLedger(runtime, {
      ...(filters.wardId === null ? {} : { wardId: filters.wardId }),
      ...(filters.cursor === null ? {} : { cursor: filters.cursor }),
      limit: REPORTING_DEFAULT_LIMIT,
    }),
  ]);

  const build = (page: PublicLedgerPage): LedgerView =>
    buildLedgerView({ messages, locale, page, filters });

  let state: LedgerState;
  if (result.ok) {
    lastRendered.keep(
      ledgerFiguresKey(ledgerSignature(filters)),
      { totals: result.totals } satisfies KeptLedgerFigures,
      result.totals.asAt,
    );
    state =
      result.entries.length === 0
        ? { kind: 'empty', view: build(result) }
        : { kind: 'loaded', view: build(result) };
  } else {
    const kept = lastRendered.read<KeptLedgerFigures>(ledgerFiguresKey(ledgerSignature(filters)));
    state =
      kept === null
        ? { kind: 'error', retryHref: ledgerHref(filters) }
        : {
            kind: 'partial',
            view: build(keptPage(kept.value)),
            asAt: kept.keptAt,
            retryHref: ledgerHref(filters),
          };
  }

  return (
    <PublicLedgerScreen
      messages={messages}
      state={state}
      filters={filters}
      choices={choices.ok ? choices.choices : null}
      wardUnavailable={!choices.ok}
    />
  );
}
