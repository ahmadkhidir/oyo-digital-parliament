'use server';

/**
 * The Public Ledger's one write (`screens.md` Footer; `C-039`, `C-033`).
 *
 * The ledger is a read, so the only form on it is the language switch. The implementation is shared
 * with the Record Home and the Commitment Register in `commitments/_lib/locale-action.ts`; this
 * module exists because a server action must be exported from a module that carries the directive.
 */
import { changeRecordLocale } from '../commitments/_lib/locale-action';

/**
 * Saves the caller's language and returns to the page the switch was posted from.
 *
 * @param formData - The `locale` field the footer's switch posts.
 */
export async function changeLocaleAction(formData: FormData): Promise<void> {
  await changeRecordLocale(formData);
}
