/**
 * The public page renderer the cache pre-warm asks (`C-086`; `C-075`, `NFR-001`, `NFR-002`,
 * `NFR-003`, `NFR-010`).
 *
 * `C-086` gives the pre-warm one authority: "re-renders what the reporting boundary already
 * produces". This adapter is that ask. A target names one of the contract's five public surfaces, and
 * the renderer resolves it by calling the reporting boundary's own read — the register, the ledger, or
 * the Record Home's two first pages — with the same use cases and the same suppression rule the public
 * route uses. It composes no figure, applies no filter of its own and publishes nothing.
 *
 * **The cache entry belongs to the reporting boundary, not here.** The read cache's key scheme and
 * generations live in `packages/platform` (`keys.ts`), and the area manual is explicit that a key
 * builder in a caller is a defect. So the renderer does not compose a key: it asks the reporting
 * boundary to re-produce the page and reports the bytes that read produced, which is what the
 * contract's `bytesWritten` counts for a pass. Writing the entry to Redis is the reporting boundary's
 * own step, and wiring that producer remains a coordination item rather than something this adapter
 * may invent by duplicating the key scheme.
 *
 * `ward-report` and `report-card` are named by the contract's target vocabulary but are not produced by
 * the reporting boundary in this phase (no ward report or report card read exists yet). A pass that
 * names one skips it, which the job counts as a page left cold; it is never rendered from an
 * approximate source.
 *
 * @module runtime/pages
 */
import { Buffer } from 'node:buffer';

import type { ClockPort, ReadCommitmentRegisterResult, ReportingPorts } from '@odp/domain';
import { readCommitmentRegister, readPublicLedger } from '@odp/domain';

import { targetFamily } from '../jobs/cache-prewarm/index.ts';
import type { PageRenderOutcome, PublicPageRenderer } from '../jobs/cache-prewarm/run.ts';

/** The page size the Record Home and the first register page render with (`C-024` default). */
export const PAGE_LIMIT = 20;

/** The furthest register page a pass will walk to; deeper pages are not hot reads. */
export const MAX_REGISTER_PAGE = 20;

/** The ledger month a target names: `YYYY-MM`. */
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** What the renderer needs. */
export interface ReportingPageRendererOptions {
  readonly reporting: ReportingPorts;
  readonly clock: ClockPort;
}

/** The `C-001` instant, seconds resolution, as every exchanged instant is formatted. */
function isoSeconds(instant: Date): string {
  return instant.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The bytes a rendered payload holds, which is what one pass reports as written. */
function sizeOf(payload: unknown): number {
  return Buffer.byteLength(JSON.stringify(payload), 'utf8');
}

/** The qualifiers of a target after its family, in the order the target printed them. */
function qualifiersOf(target: string): readonly string[] {
  return target.split(':').slice(1);
}

/** The page number a `commitment-register:page:N` target names, defaulting to the first page. */
function registerPageOf(target: string): number {
  const qualifiers = qualifiersOf(target);
  if (qualifiers.length === 0) return 1;
  if (qualifiers.length !== 2 || qualifiers[0] !== 'page') {
    throw new Error('a commitment-register target names page:<n>');
  }
  const page = Number(qualifiers[1]);
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_REGISTER_PAGE) {
    throw new Error('a commitment-register page must be between 1 and 20');
  }
  return page;
}

/** The month a `ledger` target names, or `null` for the whole published record. */
function ledgerMonthOf(target: string): string | null {
  const qualifiers = qualifiersOf(target);
  if (qualifiers.length === 0) return null;
  if (qualifiers.length !== 1) throw new Error('a ledger target names at most one month');
  const month = qualifiers[0];
  if (month === undefined || !MONTH_PATTERN.test(month)) {
    throw new Error('a ledger target names a calendar month as YYYY-MM');
  }
  return month;
}

/**
 * Create the renderer the pre-warm dispatches through.
 *
 * @param options - The reporting bundle and the clock every render is stamped with.
 */
export function createReportingPageRenderer(
  options: ReportingPageRendererOptions,
): PublicPageRenderer {
  const caller = { kind: 'public' } as const;

  /** One register page, walking the boundary's cursors to reach page `n`. */
  const registerPage = async (page: number): Promise<ReadCommitmentRegisterResult> => {
    let cursor: string | undefined;
    for (let current = 1; current <= page; current += 1) {
      const result = await readCommitmentRegister(
        caller,
        options.reporting,
        cursor === undefined ? { limit: PAGE_LIMIT } : { limit: PAGE_LIMIT, cursor },
      );
      if (!result.ok) return result;
      if (current === page) return result;
      if (result.nextCursor === null) throw new Error('the register has no such page');
      cursor = result.nextCursor;
    }
    throw new Error('the register page walk ended without a page');
  };

  const renderRegister = async (target: string): Promise<PageRenderOutcome> => {
    const result = await registerPage(registerPageOf(target));
    if (!result.ok) return { ok: false, reason: 'STORE_UNAVAILABLE' };
    return {
      ok: true,
      renderedAt: isoSeconds(options.clock.now()),
      bytes: sizeOf(result),
    };
  };

  const renderLedger = async (target: string): Promise<PageRenderOutcome> => {
    const month = ledgerMonthOf(target);
    const result = await readPublicLedger(
      caller,
      options.reporting,
      month === null ? { limit: PAGE_LIMIT } : { limit: PAGE_LIMIT, month },
    );
    if (!result.ok) return { ok: false, reason: 'STORE_UNAVAILABLE' };
    return {
      ok: true,
      renderedAt: isoSeconds(options.clock.now()),
      bytes: sizeOf(result),
    };
  };

  const renderRecordHome = async (): Promise<PageRenderOutcome> => {
    // The Record Home is the ledger's newest entries above the register's headline figures: both reads
    // are the boundary's, and neither figure is recomputed here.
    const [ledger, register] = await Promise.all([
      readPublicLedger(caller, options.reporting, { limit: PAGE_LIMIT }),
      readCommitmentRegister(caller, options.reporting, { limit: PAGE_LIMIT }),
    ]);
    if (!ledger.ok || !register.ok) return { ok: false, reason: 'STORE_UNAVAILABLE' };
    return {
      ok: true,
      renderedAt: isoSeconds(options.clock.now()),
      bytes: sizeOf({ ledger, register }),
    };
  };

  return {
    async render(target: string): Promise<PageRenderOutcome> {
      const family = targetFamily(target);
      if (family === null)
        throw new Error('the pre-warm was given a target outside its vocabulary');

      switch (family) {
        case 'record-home':
          return renderRecordHome();
        case 'commitment-register':
          return renderRegister(target);
        case 'ledger':
          return renderLedger(target);
        case 'ward-report':
        case 'report-card':
          // The reporting boundary does not produce these pages yet: a ward report needs the ward
          // snapshot read and a report card needs generation (`C-084`), neither of which exists. The
          // target stays cold rather than being rendered from an approximate source.
          throw new Error(`the reporting boundary does not produce a ${family} page yet`);
      }
    },
  };
}
