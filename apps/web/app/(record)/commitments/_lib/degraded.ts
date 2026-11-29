/**
 * The degraded fallback for a public read (`C-024`, `C-025`).
 *
 * Both read contracts answer `SERVICE_DEGRADED` with the last rendered page and its `asAt`, and both
 * screen files declare a Partial state: the totals stay, the rows are replaced by an inline error.
 * This module is that last-rendered page — the totals of the last answer this process produced for a
 * filter signature, held so a failed read can still show the figures with their date rather than an
 * empty screen.
 *
 * It is deliberately not a serving cache. It never answers a read; it is consulted only after a read
 * has refused, and what it returns is always labelled with the instant it was read. The entries are
 * bounded and evicted oldest-first, so a scan through many filters cannot grow the process.
 */
import type { CommitmentRegisterTotals, PublicLedgerTotals } from '@odp/domain';

/** One kept answer and the instant it was true at. */
export interface KeptPage<T> {
  readonly value: T;
  readonly keptAt: string;
}

/** The store's whole surface. */
export interface LastRendered {
  /** Records one successful answer under its filter signature. */
  keep<T>(key: string, value: T, keptAt: string): void;
  /** The most recent answer for a signature, or `null` when this process has none. */
  read<T>(key: string): KeptPage<T> | null;
}

/**
 * Builds a bounded last-rendered store.
 *
 * @param capacity - How many filter signatures are remembered. The oldest is dropped first.
 */
export function createLastRendered(capacity = 32): LastRendered {
  const entries = new Map<string, KeptPage<unknown>>();

  return {
    keep(key, value, keptAt) {
      // Re-inserting moves the key to the newest end, so eviction really is oldest-first.
      entries.delete(key);
      entries.set(key, { value, keptAt });
      while (entries.size > capacity) {
        const oldest = entries.keys().next();
        if (oldest.done === true) break;
        entries.delete(oldest.value);
      }
    },
    read<T>(key: string): KeptPage<T> | null {
      const entry = entries.get(key);
      return entry === undefined ? null : { value: entry.value as T, keptAt: entry.keptAt };
    },
  };
}

/**
 * The process-wide store.
 *
 * One instance per server process: a worker that has never rendered a filter has nothing to keep,
 * and the page then renders the full error state, which is the honest answer.
 */
export const lastRendered: LastRendered = createLastRendered();

/** The register figures a Partial page keeps (`C-024`). */
export interface KeptRegisterFigures {
  readonly totals: CommitmentRegisterTotals;
  readonly resultCount: number;
}

/** The ledger figures a Partial page keeps (`C-025`). */
export interface KeptLedgerFigures {
  readonly totals: PublicLedgerTotals;
}

/** The store key for one register filter signature. */
export function registerFiguresKey(signature: string): string {
  return `register:${signature}`;
}

/** The store key for one ledger filter signature. */
export function ledgerFiguresKey(signature: string): string {
  return `ledger:${signature}`;
}
