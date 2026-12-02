/**
 * The landing's role mapping (`screens/26-admin-home.md`, `operations.md` Roles and permissions).
 *
 * The test pins the least-privilege rule: a role sees only the queues it may work, the operator is
 * the one role that reaches the data-request queue, the credential panel and the release flag panel,
 * and the reviewer roles reach the moderation and legal queues their contracts name (`C-049`,
 * `C-053`) with nothing else.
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

  it('gives the operator the decision queue, the data-request queue and the operator panels', () => {
    expect(destinationsForRole('operator').map((entry) => entry.key)).toEqual([
      'queue',
      'data-requests',
      'staff-credentials',
      'flags',
    ]);
  });

  it('gives the moderator and the external reviewer the moderation log', () => {
    for (const role of ['moderator', 'external_reviewer'] as const) {
      expect(destinationsForRole(role)).toEqual([
        { key: 'moderation-log', href: '/admin/moderation' },
      ]);
      expect(roleMayOpen(role, 'moderation-log')).toBe(true);
    }
  });

  it('gives the legal reviewer the legal review queue', () => {
    expect(destinationsForRole('legal_reviewer')).toEqual([
      { key: 'legal-review', href: '/admin/legal' },
    ]);
    expect(roleMayOpen('legal_reviewer', 'legal-review')).toBe(true);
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

  it('keeps every other role out of the moderation and legal queues', () => {
    for (const role of ['response_staff', 'operator', 'ward_organiser'] as const) {
      expect(roleMayOpen(role, 'moderation-log')).toBe(false);
      expect(roleMayOpen(role, 'legal-review')).toBe(false);
    }
    expect(roleMayOpen('moderator', 'legal-review')).toBe(false);
    expect(roleMayOpen('external_reviewer', 'legal-review')).toBe(false);
    expect(roleMayOpen('legal_reviewer', 'moderation-log')).toBe(false);
  });

  it('keeps a moderator, legal reviewer, external reviewer and ward organiser out of the member queues', () => {
    for (const role of [
      'moderator',
      'legal_reviewer',
      'external_reviewer',
      'ward_organiser',
    ] as const) {
      expect(roleMayOpen(role, 'data-requests')).toBe(false);
      expect(roleMayOpen(role, 'ward-review')).toBe(false);
    }
  });

  it('gives the ward organiser nothing until assisted intake ships', () => {
    expect(destinationsForRole('ward_organiser')).toEqual([]);
  });

  it('refuses the data-request queue to response staff', () => {
    expect(roleMayOpen('response_staff', 'data-requests')).toBe(false);
    expect(roleMayOpen('response_staff', 'ward-review')).toBe(true);
  });
});
