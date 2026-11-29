/**
 * The second-factor screen's enrolment state (`screens/25-staff-totp.md`, `C-092`).
 *
 * The state the screen declares is "the enrolment QR code, then the otpauth secret with its copy
 * action, then the six-digit field". The tests render the real page against the session and the
 * sealed enrolment cookie the action already wrote, and assert what a reader and a screen reader
 * receive: a named image, the secret as text, one copy control, and the raw `otpauth` URI nowhere
 * on the page.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../../messages';
import type { StaffAccess } from '../../../../lib/staff-session/session';
import type { EnrolmentState } from '../../../../lib/staff-session/cookies';

/** The redirect the page answers with for a state this screen cannot render. */
class Redirected extends Error {
  readonly url: string;

  constructor(url: string) {
    super(url);
    this.url = url;
  }
}

vi.mock('next/navigation', () => ({
  redirect: (url: string): never => {
    throw new Redirected(url);
  },
}));

const jar = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
  }),
  headers: async () => new Headers(),
}));

/** A placeholder secret and its URI — one repeated character, never a credential. */
const SECRET = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OTPAUTH_URI =
  'otpauth://totp/Oyo%20Digital%20Parliament:operator?secret=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&issuer=Oyo%20Digital%20Parliament&algorithm=SHA1&digits=6&period=30';

const holder = vi.hoisted(() => ({
  access: null as unknown,
  enrolment: null as unknown,
}));

vi.mock('../../../../lib/staff-session/session', () => ({
  readStaffAccess: async () => holder.access,
  staffCaller: () => ({}),
}));

vi.mock('../../../../lib/staff-session/cookies', () => ({
  readStaffFlow: async () => null,
  readRecoveryCookie: async () => null,
  readEnrolmentCookie: async () => holder.enrolment,
}));

vi.mock('../../../../lib/staff-session/deps', () => ({
  getStaffAdminDependencies: async () => ({
    credentials: { cipher: { open: (value: string) => value, seal: (value: string) => value } },
  }),
}));

import StaffTotpPage from './page';

/** A password step that still owes an unenrolled second factor. */
function unenrolledAccess(): StaffAccess {
  return {
    kind: 'challenge',
    staff: {
      id: 'stf_0001',
      fullName: 'Operator One',
      role: 'operator',
      external: false,
      secondFactorSatisfied: false,
      secondFactorEnrolled: false,
      authorisedWardIds: [],
    },
    session: {
      expiresAt: '2026-11-29T10:00:00Z',
      absoluteExpiresAt: '2026-11-29T18:00:00Z',
    },
    token: 'staffsession0000000000000001',
    startedAt: '2026-11-29T09:00:00Z',
  };
}

/** The page's props for one render. */
function pageProps(): { readonly searchParams: Promise<Record<string, string>> } {
  return { searchParams: Promise.resolve({}) };
}

describe('StaffTotpPage enrolment state (screens/25-staff-totp.md)', () => {
  beforeEach(() => {
    jar.clear();
    holder.access = unenrolledAccess();
    holder.enrolment = null;
  });

  it('renders the QR before the secret, the secret itself and one copy control', async () => {
    const copy = catalogues['en-NG'].staff.totp;
    const enrolment: EnrolmentState = { secret: SECRET, otpauthUri: OTPAUTH_URI };
    holder.enrolment = enrolment;

    const { container } = render(await StaffTotpPage(pageProps()));

    const qr = screen.getByRole('img', { name: copy.qrLabel });
    const secret = screen.getByText(SECRET);
    const copyControl = screen.getByRole('button', { name: copy.copySecret });

    expect(qr.compareDocumentPosition(secret) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(copy.qrHint)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.confirmEnrolment })).toBeInTheDocument();
    // The copy control sits under the secret, and nothing else on the screen offers it.
    expect(secret.compareDocumentPosition(copyControl) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(screen.getAllByRole('button', { name: copy.copySecret })).toHaveLength(1);
    // The URI is encoded, never printed: it is not visible text anywhere on the page.
    expect(container.textContent).not.toContain('otpauth://');
  });

  it('renders the QR and its accessible name from the yo-NG catalogue', async () => {
    jar.set('odp_locale', 'yo-NG');
    const copy = catalogues['yo-NG'].staff.totp;
    holder.enrolment = { secret: SECRET, otpauthUri: OTPAUTH_URI };

    const { container } = render(await StaffTotpPage(pageProps()));

    expect(screen.getByRole('img', { name: copy.qrLabel })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.copySecret })).toBeInTheDocument();
    expect(container.textContent).not.toContain('otpauth://');
  });

  it('offers the begin action, and no QR, before an enrolment exists', async () => {
    const copy = catalogues['en-NG'].staff.totp;

    render(await StaffTotpPage(pageProps()));

    expect(screen.getByRole('button', { name: copy.startEnrolment })).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.copySecret })).not.toBeInTheDocument();
  });
});
