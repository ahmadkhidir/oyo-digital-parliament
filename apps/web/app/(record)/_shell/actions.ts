'use server';

/**
 * The record's language write (`screens.md` Footer; `C-039`, `C-033`).
 *
 * The group layout owns the shared footer, so it also owns the server action that action posts
 * to. The implementation stays in the register's `_lib/locale-action.ts`: one rule for the
 * session-scoped choice and the member's account locale, used by every record route.
 */
import { changeRecordLocale } from '../commitments/_lib/locale-action';

export async function changeLocaleAction(formData: FormData): Promise<void> {
  await changeRecordLocale(formData);
}
