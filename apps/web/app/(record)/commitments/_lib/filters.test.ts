/**
 * The Commitment Register's address (`screens/08-commitment-register.md`, `C-024`).
 *
 * The screen promises that a filter state in the address reproduces the same view on reload, so the
 * reading and the rebuilding are exercised together: what is read must be what is written.
 */
import { describe, expect, it } from 'vitest';
import {
  activeRegisterFilters,
  clearRegisterHref,
  readRegisterFilters,
  registerHref,
  registerSignature,
} from './filters';

describe('the commitment register address (C-024)', () => {
  it('reads the contract’s own filter names from the query', () => {
    const filters = readRegisterFilters({
      ward: 'wrd_01',
      area: 'Ibadan North',
      pillar: 'health',
      status: 'committed',
      c: 'cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    expect(filters).toEqual({
      wardId: 'wrd_01',
      localGovernmentArea: 'Ibadan North',
      pillar: 'health',
      status: 'committed',
      cursor: 'cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });
    expect(activeRegisterFilters(filters)).toEqual(['ward', 'area', 'pillar', 'status']);
  });

  it('treats an absent, empty or repeated parameter as no filter', () => {
    expect(readRegisterFilters({})).toEqual({
      wardId: null,
      localGovernmentArea: null,
      pillar: null,
      status: null,
      cursor: null,
    });
    expect(readRegisterFilters({ ward: '', pillar: '  ' }).pillar).toBeNull();
    expect(readRegisterFilters({ pillar: ['health', 'education'] }).pillar).toBeNull();
  });

  it('rebuilds the same address it read', () => {
    const filters = readRegisterFilters({ ward: 'wrd_01', pillar: 'health' });
    expect(registerHref(filters)).toBe('/commitments?ward=wrd_01&pillar=health');
  });

  it('clears one filter without disturbing the others', () => {
    const filters = readRegisterFilters({ ward: 'wrd_01', pillar: 'health', status: 'slipped' });
    expect(registerHref(filters, { pillar: null, c: null })).toBe(
      '/commitments?ward=wrd_01&status=slipped',
    );
    expect(clearRegisterHref(filters)).toBe('/commitments');
  });

  it('keys a page by every filter including its cursor', () => {
    const first = readRegisterFilters({ pillar: 'health' });
    const second = readRegisterFilters({ pillar: 'health', c: 'cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ' });

    expect(registerSignature(first)).not.toBe(registerSignature(second));
    expect(registerSignature(first)).toBe(
      registerSignature(readRegisterFilters({ pillar: 'health' })),
    );
  });
});
