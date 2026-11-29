/**
 * Resolves the ledger's reconciliation sentence from the message catalogue (`C-025`, `FEAT-008`,
 * `NFR-003`; `apps/web/AGENTS.md`: every interface string resolves from `messages/`).
 *
 * `packages/domain` names the sentence by key — `LEDGER_RECONCILIATION_NOTE_KEY` — so the domain
 * package carries no interface copy. A public answer must print the sentence and never the key, so
 * the route handler reads the dotted key out of the catalogue for the requested locale here, before
 * the answer leaves the boundary.
 *
 * An unknown locale falls back to English, the documented default for a visitor who made no choice.
 * An unknown key is not copy — it is a defect — so this returns `null` and the handler refuses the
 * answer rather than printing a message key to a reader.
 */
import { LAUNCH_LOCALES, getMessages, type LaunchLocale, type Messages } from '../../../../messages';

/** The default the catalogue itself falls back to for a locale the product does not ship. */
const DEFAULT_LOCALE: LaunchLocale = 'en-NG';

/** The launch locale for a requested value, or the default when the value is not one we ship. */
function launchLocaleOf(requested: string): LaunchLocale {
  return (LAUNCH_LOCALES as readonly string[]).includes(requested)
    ? (requested as LaunchLocale)
    : DEFAULT_LOCALE;
}

/** Reads a dotted catalogue path as a sentence, or `null` when no sentence sits at that path. */
function readSentence(messages: Messages, key: string): string | null {
  let node: unknown = messages;
  for (const segment of key.split('.')) {
    if (typeof node !== 'object' || node === null) return null;
    node = (node as Readonly<Record<string, unknown>>)[segment];
  }
  return typeof node === 'string' ? node : null;
}

/**
 * The reconciliation sentence in the requested locale, or `null` for a key the catalogue lacks.
 *
 * The locale arrives from the visitor's stored choice; `Accept-Language` never decides it (`C-001`).
 */
export function resolveLedgerNote(key: string, requestedLocale: string): string | null {
  return readSentence(getMessages(launchLocaleOf(requestedLocale)), key);
}
