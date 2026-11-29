/**
 * The Public Ledger's address (`screens/09-public-ledger.md`, `C-025`).
 *
 * The ledger's filter is the ward, and its pages are cursors. Both live in the query string so a
 * reload and a shared link reproduce the same view, and the period the totals cover is the contract's
 * own answer rather than a guess made here.
 */

/** One search-parameter bag, as the App Router hands it to a page. */
export type SearchQuery = Readonly<Record<string, string | string[] | undefined>>;

/** The ledger's filter state, exactly as the address states it. */
export interface LedgerFilters {
  readonly wardId: string | null;
  readonly cursor: string | null;
}

/** One query value as a single string, or `null` for an absent or repeated parameter. */
function single(query: SearchQuery, name: string): string | null {
  const raw = query[name];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Reads the ledger's filters from the address.
 *
 * @param query - The page's search parameters.
 */
export function readLedgerFilters(query: SearchQuery): LedgerFilters {
  return { wardId: single(query, 'ward'), cursor: single(query, 'c') };
}

/**
 * The store key one answer is kept under.
 *
 * The cursor is part of the key: a Partial page restores the figures of the page that failed.
 */
export function ledgerSignature(filters: LedgerFilters): string {
  return [filters.wardId ?? '', filters.cursor ?? ''].join('|');
}

/**
 * The address of the ledger under a filter state.
 *
 * @param filters - The filters in force.
 * @param overrides - Values to replace; `null` removes one.
 */
export function ledgerHref(
  filters: LedgerFilters,
  overrides: Partial<Record<'ward' | 'c', string | null>> = {},
): string {
  const params = new URLSearchParams();
  const ward = 'ward' in overrides ? overrides.ward : filters.wardId;
  const cursor = 'c' in overrides ? overrides.c : filters.cursor;
  if (ward !== null && ward !== undefined && ward !== '') params.set('ward', ward);
  if (cursor !== null && cursor !== undefined && cursor !== '') params.set('c', cursor);
  const text = params.toString();
  return text === '' ? '/declined' : `/declined?${text}`;
}

/** The address with no ward filter: the whole published ledger. */
export function clearLedgerHref(filters: LedgerFilters): string {
  return ledgerHref(filters, { ward: null, c: null });
}
