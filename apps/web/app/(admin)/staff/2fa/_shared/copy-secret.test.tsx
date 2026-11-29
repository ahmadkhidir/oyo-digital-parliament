/**
 * The copy control (`screens/25-staff-totp.md` Copy secret, `NFR-044`).
 *
 * The control must copy the visible secret, say so in a live region, and say plainly when the
 * browser cannot copy at all — the case a reader on an insecure origin meets.
 *
 * The click is dispatched directly rather than through `user-event`, because that library installs
 * its own clipboard stub on `navigator`, which would hide the real success and failure paths this
 * test exists to prove.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { catalogues } from '../../../../../messages';
import { CopySecret } from './copy-secret';

const copy = catalogues['en-NG'].staff.totp;
/** A placeholder secret — one repeated character — never a credential. */
const SECRET = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** Puts a clipboard on this jsdom navigator, or removes it to model an insecure origin. */
function setClipboard(clipboard: { writeText: (text: string) => Promise<void> } | null): void {
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
}

/** The control with the English catalogue, as the page paints it. */
function renderControl(): void {
  render(
    <CopySecret
      secret={SECRET}
      label={copy.copySecret}
      copiedMessage={copy.secretCopied}
      failedMessage={copy.secretCopyFailed}
    />,
  );
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('CopySecret (screens/25-staff-totp.md)', () => {
  it('copies the secret and announces success in a live region', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
    setClipboard({ writeText });
    renderControl();

    fireEvent.click(screen.getByRole('button', { name: copy.copySecret }));

    expect(writeText).toHaveBeenCalledWith(SECRET);
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(copy.secretCopied),
    );
  });

  it('announces the manual fallback when the clipboard API is unavailable', async () => {
    setClipboard(null);
    renderControl();

    fireEvent.click(screen.getByRole('button', { name: copy.copySecret }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(copy.secretCopyFailed),
    );
  });

  it('announces the manual fallback when the browser refuses the write', async () => {
    setClipboard({ writeText: async () => Promise.reject(new Error('denied')) });
    renderControl();

    fireEvent.click(screen.getByRole('button', { name: copy.copySecret }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(copy.secretCopyFailed),
    );
  });

  it('renders the live region before the first press, so the announcement has somewhere to land', () => {
    renderControl();

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});
