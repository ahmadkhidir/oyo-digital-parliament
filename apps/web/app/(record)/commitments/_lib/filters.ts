/**
 * The Commitment Register's address (`screens/08-commitment-register.md`, `C-024`).
 *
 * The filter state lives in the query string, so a reload, a shared link and the pagination links all
 * reproduce the same view. This module only reads and rebuilds that text: the values' validity is
 * the domain's question, and a filter the contract refuses is answered by the read itself.
 *
 * The screen's one "Ward filter" is rendered as two selects, because `C-024` accepts a ward and a
 * local government area as separate filters and the screen's purpose names both ("by ward and by
 * pillar"; "Restricts the register to one ward or local government area"). One select cannot post two
 * parameter names, and inventing a combined value would put a value in the address that the contract
 * never accepts.
 */

/** One search-parameter bag, as the App Router hands it to a page. */
export type SearchQuery = Readonly<Record<string, string | string[] | undefined>>;

/** The register's filter state, exactly as the address states it. */
export interface RegisterFilters {
  readonly wardId: string | null;
  readonly localGovernmentArea: string | null;
  readonly pillar: string | null;
  readonly status: string | null;
  readonly cursor: string | null;
}

/** The filter names the address can carry. */
export type RegisterFilterName = 'ward' | 'area' | 'pillar' | 'status';

/** One query value as a single string, or `null` for an absent or repeated parameter. */
function single(query: SearchQuery, name: string): string | null {
  const raw = query[name];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Reads the register's filters from the address.
 *
 * @param query - The page's search parameters.
 */
export function readRegisterFilters(query: SearchQuery): RegisterFilters {
  return {
    wardId: single(query, 'ward'),
    localGovernmentArea: single(query, 'area'),
    pillar: single(query, 'pillar'),
    status: single(query, 'status'),
    cursor: single(query, 'c'),
  };
}

/** The filter names in force, in the screen's own order. */
export function activeRegisterFilters(filters: RegisterFilters): readonly RegisterFilterName[] {
  const active: RegisterFilterName[] = [];
  if (filters.wardId !== null) active.push('ward');
  if (filters.localGovernmentArea !== null) active.push('area');
  if (filters.pillar !== null) active.push('pillar');
  if (filters.status !== null) active.push('status');
  return active;
}

/**
 * The store key one answer is kept under.
 *
 * The cursor is part of the key: a Partial page restores the figures of the page that failed, not the
 * figures of a different page of the same filters.
 */
export function registerSignature(filters: RegisterFilters): string {
  return [
    filters.wardId ?? '',
    filters.localGovernmentArea ?? '',
    filters.pillar ?? '',
    filters.status ?? '',
    filters.cursor ?? '',
  ].join('|');
}

/** Builds a query string from named values, dropping the empty ones. */
export function queryString(values: Readonly<Record<string, string | null>>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== null && value !== '') params.set(name, value);
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/** An override of one or more filter values; `null` clears the filter. */
export type RegisterOverrides = Partial<Record<RegisterFilterName | 'c', string | null>>;

/**
 * The address of the register under a filter state.
 *
 * @param filters - The filters in force.
 * @param overrides - Values to replace; `null` removes one, so clearing a filter is one call.
 */
export function registerHref(filters: RegisterFilters, overrides: RegisterOverrides = {}): string {
  const base: Record<string, string | null> = {
    ward: filters.wardId,
    area: filters.localGovernmentArea,
    pillar: filters.pillar,
    status: filters.status,
    c: filters.cursor,
  };
  for (const [name, value] of Object.entries(overrides)) base[name] = value ?? null;
  return `/commitments${queryString(base)}`;
}

/** The address with no filter and no cursor: the register's own view. */
export function clearRegisterHref(filters: RegisterFilters): string {
  return registerHref(filters, { ward: null, area: null, pillar: null, status: null, c: null });
}
