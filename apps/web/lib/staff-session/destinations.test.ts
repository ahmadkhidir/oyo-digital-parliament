/**
 * The landing's role mapping (`screens/26-admin-home.md`, `operations.md` Roles and permissions).
 *
 * The test pins the least-privilege rule: a role sees only the queues it may work, and the operator
 * is the one role that reaches the data-request queue, the credential panel and the release flag panel.
 */
import { describe, expect, it } from 'vitest';
import { destinationsForRole, roleMayOpen } from './destinations';

describe('admin destinations', () => {
  it('gives response staff the decision queue, the ward review queue and nothing else', () => {
    expect(destinationsForRole('response_staff').map((entry) => entry.key)).toEqual([
      'queue',
      'ward-review',
    ]);
  });

  it('gives the operator the queues, the credential panel and the flag panel', () => {
    expect(destinationsForRole('operator').map((entry) => entry.key)).toEqual([
      'queue',
      'ward-review',
      'data-requests',
      'staff-credentials',
      'flags',
    ]);
  });

  it('links the decision queue at /admin/queue for the roles that work it', () => {
    expect(roleMayOpen('response_staff', 'queue')).toBe(true);
    expect(roleMayOpen('operator', 'queue')).toBe(true);
    expect(destinationsForRole('response_staff')).toContainEqual({
      key: 'queue',
      href: '/admin/queue',
    });
    for (const role of [
      'ward_organiser',
      'moderator',
      'external_reviewer',
      'legal_reviewer',
    ] as const) {
      expect(roleMayOpen(role, 'queue')).toBe(false);
    }
  });

  it('refuses the flag panel to every role but the operator', () => {
    for (const role of [
      'response_staff',
      'moderator',
      'legal_reviewer',
      'external_reviewer',
      'ward_organiser',
    ] as const) {
      expect(roleMayOpen(role, 'flags')).toBe(false);
    }
    expect(roleMayOpen('operator', 'flags')).toBe(true);
  });

  it('keeps a moderator, legal reviewer, external reviewer and ward organiser out of both queues', () => {
    for (const role of [
      'moderator',
      'legal_reviewer',
      'external_reviewer',
      'ward_organiser',
    ] as const) {
      expect(destinationsForRole(role)).toEqual([]);
      expect(roleMayOpen(role, 'data-requests')).toBe(false);
      expect(roleMayOpen(role, 'ward-review')).toBe(false);
    }
  });

  it('refuses the data-request queue to response staff', () => {
    expect(roleMayOpen('response_staff', 'data-requests')).toBe(false);
    expect(roleMayOpen('response_staff', 'ward-review')).toBe(true);
  });
});
