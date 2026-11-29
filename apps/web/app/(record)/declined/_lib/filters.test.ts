/**
 * The Public Ledger's address (`screens/09-public-ledger.md`, `C-025`).
 *
 * The ledger's filter is the ward and its pages are cursors; what is read from the address must be
 * what is written back, so a reload and a shared link reproduce the same view.
 */
import { describe, expect, it } from 'vitest';
import { clearLedgerHref, ledgerHref, ledgerSignature, readLedgerFilters } from './filters';

describe('the public ledger address (C-025)', () => {
  it('reads the ward and the cursor from the query', () => {
    expect(readLedgerFilters({ ward: 'wrd_01', c: 'cur_01J9ZB4F6G8H1J3K5L7M9NPQR' })).toEqual({
      wardId: 'wrd_01',
      cursor: 'cur_01J9ZB4F6G8H1J3K5L7M9NPQR',
    });
  });

  it('treats an absent, empty or repeated parameter as no filter', () => {
    expect(readLedgerFilters({})).toEqual({ wardId: null, cursor: null });
    expect(readLedgerFilters({ ward: '  ' }).wardId).toBeNull();
    expect(readLedgerFilters({ ward: ['a', 'b'] }).wardId).toBeNull();
  });

  it('rebuilds the same address it read, and clears one value at a time', () => {
    const filters = readLedgerFilters({ ward: 'wrd_01', c: 'cur_01J9ZB4F6G8H1J3K5L7M9NPQR' });

    expect(ledgerHref(filters)).toBe('/declined?ward=wrd_01&c=cur_01J9ZB4F6G8H1J3K5L7M9NPQR');
    expect(ledgerHref(filters, { c: null })).toBe('/declined?ward=wrd_01');
    expect(clearLedgerHref(filters)).toBe('/declined');
    expect(ledgerHref(filters, { c: 'cur_01J9ZB4F6G8H1J3K5L7M9NPQR' })).toContain(
      'c=cur_01J9ZB4F6G8H1J3K5L7M9NPQR',
    );
  });

  it('keys a page by the ward and the cursor', () => {
    expect(ledgerSignature({ wardId: 'wrd_01', cursor: null })).not.toBe(
      ledgerSignature({ wardId: 'wrd_01', cursor: 'cur_01J9ZB4F6G8H1J3K5L7M9NPQR' }),
    );
  });
});
