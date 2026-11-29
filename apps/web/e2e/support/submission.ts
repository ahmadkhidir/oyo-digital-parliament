/**
 * Submission helpers shared by the Phase 2 flows.
 *
 * The success panel carries its reference as a sentence (`Reference: ODP-000123`), not a definition
 * list, so every flow reads it through this one helper rather than guessing at the markup.
 */
import { expect, type Page } from '@playwright/test';

/**
 * Read the reference the publication success panel printed.
 *
 * @param page - The page showing the success panel.
 * @returns The `ODP-######` reference.
 */
export async function publishedReference(page: Page): Promise<string> {
  const line = page.getByText(/^Reference: ODP-[0-9]{6}$/).first();
  await expect(line).toBeVisible();
  const match = /ODP-[0-9]{6}/.exec(await line.innerText());
  if (match === null) throw new Error('the publication panel named no reference');
  return match[0];
}
