/**
 * Commitment Register — `docs/OyoDigitalParliament/screens/08-commitment-register.md`, wired to
 * `C-024` (the commitment register read).
 *
 * The screen states resolve on the server wherever a datum decides them:
 *
 * - **Loaded** - the totals, the filters, the result count, the rows and the ledger link.
 * - **Empty** - a filter narrowed a populated register to nothing; the page names the filter and
 *   offers the way back. It is told apart from the next state by the register's own totals, which a
 *   filter never moves (`C-024`).
 * - **Never populated** - the register holds no commitment at all; the page says so with its as-at
 *   date rather than showing four zeroes as if they were a record.
 * - **Partial** - the read refused after a previous page of the same filters had been read. The
 *   totals of that page render with the instant they were true at, and an inline error takes the
 *   place of the rows: a stale figure is never shown as current (`C-024`, and `_lib/degraded.ts`).
 * - **Error** - the read refused and this process holds no earlier answer; nothing is shown as
 *   current and the retry re-asks for the same view.
 * - **Invalid filter** - an address names a pillar, a status or a ward the contract does not accept;
 *   the refusal is stated before a list is fetched, which is the screen's own edge case.
 * - **Staff mode** - a response staff member's staff session is satisfied and holds the response
 *   role; the register as everyone reads it, with a status control and a reason field on each
 *   commitment (`C-045`).
 * - **No permission** - every other reader, signed in or not: the same register with no status
 *   control and no reason field, and no staff name anywhere on the screen.
 *
 * The screen's Loading state is deliberately not a route `loading.tsx`: a streamed segment delivers
 * the register inside a hidden boundary that only scripting reveals, and this public read must render
 * its content with scripting disabled (`apps/web/AGENTS.md` Discipline). The document is buffered
 * instead, so the register is complete in the first response; the wait before that response is the
 * browser's own loading state. The absence of the boundaried skeleton is reported to the coordinator
 * against the screen's state table.
 *
 * The page size is the contract's default (`C-024`: 20, maximum 50); the cursor lives in the
 * address so a reload reproduces the same page.
 */
import type { Metadata } from 'next';
import { COMMITMENT_REGISTER_LEDGER_PATH, REPORTING_DEFAULT_LIMIT } from '@odp/domain';
import type { CommitmentRegisterPage as RegisterPage } from '@odp/domain';
import { getMessages, type LaunchLocale } from '../../../messages';
import { resolveLocale } from '../../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../../lib/session/session-cookies';
import { resolveMyRecordSession } from '../me/_lib/runtime';
import { registerFiguresKey, lastRendered, type KeptRegisterFigures } from './_lib/degraded';
import {
  clearRegisterHref,
  readRegisterFilters,
  registerHref,
  registerSignature,
  type SearchQuery,
} from './_lib/filters';
import {
  getRecordRuntime,
  listWardChoices,
  readRegister,
  resolveRegisterStaff,
} from './_lib/runtime';
import { buildRegisterView, neverPopulated, type RegisterView } from './_lib/view';
import { changeCommitmentStatusAction } from './actions';
import { CommitmentRegisterScreen, type RegisterState } from './_shared/screen';

export async function generateMetadata(): Promise<Metadata> {
  const copy = getMessages(await resolveLocale()).commitments;
  return { title: copy.title, description: copy.intro };
}

/** The reason line for a query the domain refused, named by the field it refused. */
function invalidReason(
  copy: ReturnType<typeof getMessages>['commitments'],
  fields: Readonly<Record<string, string>>,
  code: 'VALIDATION_FAILED' | 'NOT_FOUND',
): string {
  if (code === 'NOT_FOUND') return copy.states.wardNotFound;
  const field = Object.keys(fields)[0];
  if (field === undefined) return copy.states.invalidQuery;
  const label =
    field === 'pillar'
      ? copy.filters.pillar
      : field === 'status'
        ? copy.filters.status
        : field === 'wardId'
          ? copy.filters.ward
          : field;
  return copy.states.invalidFilter.replace('{field}', label);
}

/** The page-like object a Partial state renders from: the kept figures and no rows. */
function keptPage(figures: KeptRegisterFigures): RegisterPage {
  return {
    totals: figures.totals,
    resultCount: figures.resultCount,
    commitments: [],
    ledgerPath: COMMITMENT_REGISTER_LEDGER_PATH,
    nextCursor: null,
    hasMore: false,
  };
}

/** Resolves the state one read produced. */
function pageState(page: RegisterPage, build: (page: RegisterPage) => RegisterView): RegisterState {
  if (neverPopulated(page)) return { kind: 'never', view: build(page) };
  if (page.resultCount === 0) return { kind: 'empty', view: build(page) };
  return { kind: 'loaded', view: build(page) };
}

export default async function CommitmentRegisterPage({
  searchParams,
}: {
  readonly searchParams: Promise<SearchQuery>;
}) {
  const filters = readRegisterFilters(await searchParams);
  const token = await presentedMemberSessionToken();
  const session = await resolveMyRecordSession(token);
  const locale: LaunchLocale =
    session.kind === 'member' ? session.member.locale : await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.commitments;

  // Staff mode is resolved from the staff cookie and the response role, never from the page's own
  // member session. Everyone else — signed out, a member, another staff role — reads the register as
  // published and receives no status control (`screens/08`, No permission).
  const staff = await resolveRegisterStaff();
  const staffMode = staff !== null;

  const runtime = await getRecordRuntime();
  const [choices, result] = await Promise.all([
    listWardChoices(runtime).catch(() => ({ ok: false as const })),
    readRegister(runtime, {
      ...(filters.wardId === null ? {} : { wardId: filters.wardId }),
      ...(filters.localGovernmentArea === null
        ? {}
        : { localGovernmentArea: filters.localGovernmentArea }),
      ...(filters.pillar === null ? {} : { pillar: filters.pillar }),
      ...(filters.status === null ? {} : { status: filters.status }),
      ...(filters.cursor === null ? {} : { cursor: filters.cursor }),
      limit: REPORTING_DEFAULT_LIMIT,
    }),
  ]);

  const wardNames = new Map(
    (choices.ok ? choices.choices.wards : []).map((ward) => [ward.id, ward.name] as const),
  );
  const build = (page: RegisterPage): RegisterView =>
    buildRegisterView({ messages, locale, page, filters, wards: wardNames });

  let state: RegisterState;
  if (result.ok) {
    lastRendered.keep(
      registerFiguresKey(registerSignature(filters)),
      { totals: result.totals, resultCount: result.resultCount } satisfies KeptRegisterFigures,
      result.totals.asAt,
    );
    state = pageState(result, build);
  } else if (result.code === 'VALIDATION_FAILED' || result.code === 'NOT_FOUND') {
    state = {
      kind: 'invalid',
      reason: invalidReason(copy, result.fields, result.code),
      clearHref: clearRegisterHref(filters),
    };
  } else {
    const kept = lastRendered.read<KeptRegisterFigures>(
      registerFiguresKey(registerSignature(filters)),
    );
    state =
      kept === null
        ? { kind: 'error', retryHref: registerHref(filters) }
        : {
            kind: 'partial',
            view: build(keptPage(kept.value)),
            asAt: kept.keptAt,
            retryHref: registerHref(filters),
          };
  }

  return (
    <CommitmentRegisterScreen
      messages={messages}
      state={state}
      filters={filters}
      choices={choices.ok ? choices.choices : null}
      wardUnavailable={!choices.ok}
      staffMode={staffMode}
      staffAction={changeCommitmentStatusAction}
    />
  );
}
