/**
 * The admin landing's role-scoped destinations (`screens/26-admin-home.md`, `operations.md` Roles
 * and permissions).
 *
 * The landing answers one question — what may this person work now — and it must never guess. This
 * module is the single mapping from a staff role to the destinations that role may open. A
 * destination whose screen has not landed in this phase is absent rather than linked to a route that
 * would answer 404: the grid grows as each queue ships, and the role scoping is typed so a new role
 * cannot be added without deciding its destinations.
 */
import type { StaffRole } from '@odp/domain';

/** One destination the landing may show. */
export type AdminDestinationKey =
  | 'queue'
  | 'ward-review'
  | 'moderation-log'
  | 'legal-review'
  | 'data-requests'
  | 'staff-credentials'
  | 'flags';

/** A destination's stable route and the panel id the landing anchors to. */
export interface AdminDestination {
  readonly key: AdminDestinationKey;
  readonly href: string;
  /** A fragment the same page carries, for a panel that lives on the landing itself. */
  readonly panel?: string;
}

/** Every destination this phase implements. */
const DESTINATIONS: Readonly<Record<AdminDestinationKey, AdminDestination>> = {
  queue: { key: 'queue', href: '/admin/queue' },
  'ward-review': { key: 'ward-review', href: '/admin/wards/review' },
  'moderation-log': { key: 'moderation-log', href: '/admin/moderation' },
  'legal-review': { key: 'legal-review', href: '/admin/legal' },
  'data-requests': { key: 'data-requests', href: '/admin/data-requests' },
  'staff-credentials': {
    key: 'staff-credentials',
    href: '/admin#staff-credentials',
    panel: 'staff-credentials',
  },
  flags: { key: 'flags', href: '/admin#release-flags', panel: 'release-flags' },
};

/**
 * The destinations a role may work.
 *
 * Response staff work the decision queue and the ward review queue. The moderator reads their own
 * removal log and the external reviewer reads every removal (`C-049`); the legal reviewer works the
 * legal review queue (`C-053`). The operator may read the decision queue and owns the data request
 * queue, the Staff credentials panel and the release flag panel. The operator does not receive the
 * ward review queue: it reads a resident's own description and residence, and `operations.md` scopes
 * every role except response staff away from that member personal data. The operator does not receive
 * the moderation or legal queues either: `C-049` and `C-053` scope those reads to the reviewer roles,
 * so a destination there would open a screen that refuses the operator. The ward organiser receives
 * an empty list until the assisted intake screen ships in a later phase; the landing then renders its
 * Empty state rather than inventing a destination.
 */
export function destinationsForRole(role: StaffRole): readonly AdminDestination[] {
  switch (role) {
    case 'response_staff':
      return [DESTINATIONS['queue'], DESTINATIONS['ward-review']];
    case 'moderator':
    case 'external_reviewer':
      return [DESTINATIONS['moderation-log']];
    case 'legal_reviewer':
      return [DESTINATIONS['legal-review']];
    case 'operator':
      return [
        DESTINATIONS['queue'],
        DESTINATIONS['data-requests'],
        DESTINATIONS['staff-credentials'],
        DESTINATIONS['flags'],
      ];
    case 'ward_organiser':
      return [];
  }
}

/** Whether a role may open one destination. Used by each route's own role check. */
export function roleMayOpen(role: StaffRole, key: AdminDestinationKey): boolean {
  return destinationsForRole(role).some((destination) => destination.key === key);
}
