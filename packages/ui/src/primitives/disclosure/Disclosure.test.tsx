/**
 * Disclosure tests (`packages/ui/AGENTS.md`, every state; `NFR-044`): closed, open, default-open
 * and the accessibility check in both token families and launch locales.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { expectNoViolations } from '../../test/a11y';
import { Disclosure } from './Disclosure';

describe('Disclosure', () => {
  it('opens its detail from the native summary when clicked', async () => {
    const user = userEvent.setup();
    render(
      <Disclosure title="What is held about me">
        <p>Every field the platform holds.</p>
      </Disclosure>,
    );

    const summary = screen.getByText('What is held about me');
    const details = summary.closest('details');
    expect(details?.open).toBe(false);

    await user.click(summary);
    expect(details?.open).toBe(true);
    expect(screen.getByText('Every field the platform holds.')).toBeVisible();
  });

  it('starts open when the caller asks for it', () => {
    render(
      <Disclosure title="Correct my details" defaultOpen>
        <p>The correction form.</p>
      </Disclosure>,
    );
    expect(screen.getByText('Correct my details').closest('details')?.open).toBe(true);
  });

  it('passes axe in both families and launch locales (NFR-044)', async () => {
    for (const [lang, body] of [
      ['en', 'The full reason.'],
      ['yo', 'Ìdí ní kíkún.'],
    ] as const) {
      for (const mode of ['light', 'dark'] as const) {
        const { container, unmount } = render(
          <Disclosure title={lang === 'en' ? 'The reason' : 'Ìdí'} defaultOpen>
            <p>{body}</p>
          </Disclosure>,
        );
        await expectNoViolations(container, mode, lang);
        unmount();
      }
    }
  });
});
