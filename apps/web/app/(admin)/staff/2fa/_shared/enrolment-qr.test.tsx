/**
 * The enrolment QR's server-rendered symbol (`screens/25-staff-totp.md` Enrolment QR code, `C-092`).
 *
 * The image must be a real accessible image with a purpose in its name, and its drawing must come
 * from the URI the begin step returned — not from a placeholder and not from the text secret.
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../../../messages';
import { EnrolmentQr } from './enrolment-qr';

/**
 * The two URIs carry placeholder secrets — one repeated character each — so the test proves the
 * symbol follows its input without embedding anything that resembles a credential.
 */
const FIRST_URI =
  'otpauth://totp/Oyo%20Digital%20Parliament:operator?secret=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&issuer=Oyo%20Digital%20Parliament&algorithm=SHA1&digits=6&period=30';
const SECOND_URI =
  'otpauth://totp/Oyo%20Digital%20Parliament:reviewer?secret=BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB&issuer=Oyo%20Digital%20Parliament&algorithm=SHA1&digits=6&period=30';

describe('EnrolmentQr (screens/25-staff-totp.md, C-092)', () => {
  it('renders one image named for its purpose', () => {
    const label = catalogues['en-NG'].staff.totp.qrLabel;
    render(<EnrolmentQr uri={FIRST_URI} label={label} />);

    expect(screen.getByRole('img', { name: label })).toBeInTheDocument();
  });

  it('draws the modules of the URI it was given', () => {
    const { container: first } = render(<EnrolmentQr uri={FIRST_URI} label="enrolment" />);
    const firstPath = first.querySelector('path')?.getAttribute('d') ?? '';
    const { container: second } = render(<EnrolmentQr uri={SECOND_URI} label="enrolment" />);
    const secondPath = second.querySelector('path')?.getAttribute('d') ?? '';

    expect(firstPath).not.toBe('');
    expect(secondPath).not.toBe('');
    expect(firstPath).not.toBe(secondPath);
  });

  it('keeps the quiet zone a scanner needs around the symbol', () => {
    const { container } = render(<EnrolmentQr uri={FIRST_URI} label="enrolment" />);

    const svg = container.querySelector('svg');
    const side = Number(svg?.getAttribute('viewBox')?.split(' ').at(-1));
    const background = container.querySelector('rect');
    expect(Number(background?.getAttribute('width'))).toBe(side);

    // Every path command starts inside the four-module margin, never on the edge.
    const coordinates = [...(container.querySelector('path')?.getAttribute('d') ?? '').matchAll(
      /M(\d+) (\d+)/g,
    )];
    expect(coordinates.length).toBeGreaterThan(0);
    for (const [, x, y] of coordinates) {
      expect(Number(x)).toBeGreaterThanOrEqual(4);
      expect(Number(y)).toBeGreaterThanOrEqual(4);
    }
  });
});
