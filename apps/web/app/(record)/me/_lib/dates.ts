/**
 * Date rendering for the member's own surface (`C-001` calendar, `docs` `nfr.md` Data lifecycle).
 *
 * The shared formatter lives in `lib/i18n/format`, so a record date reads the same wherever it is
 * written and always names its month (`NFR-044`). This module keeps the member surface's import
 * path while the shared helper is the only implementation.
 */
export { formatRecordDate } from '../../../../lib/i18n/format';
