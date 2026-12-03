/**
 * The assisted-intake action's launch switch (`release.md` Rollout Phases & Feature Flags, `C-069`,
 * `FEAT-004`, `screens/14-assisted-intake.md`).
 *
 * `release.md` keeps `assisted_intake` off until the ward-organiser pilot and names its kill switch as
 * "Intake stops; residents register themselves". The action re-reads the stored flag itself rather
 * than trusting the page, so an otherwise authorised organiser is refused at the server boundary when
 * the switch is off and nothing is recorded.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readActionRequest: vi.fn(),
  readStaffAccess: vi.fn(),
  getStaffAdminDependencies: vi.fn(),
  assistedIntakeEnabled: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock('../../../../lib/http/rate-limit', () => ({
  readActionRequest: mocks.readActionRequest,
  actionRefusal: vi.fn(),
}));

vi.mock('../../../../lib/logging', () => ({
  newCorrelationId: () => 'req_TEST1',
}));

vi.mock('../../../../lib/staff-session/session', () => ({
  readStaffAccess: mocks.readStaffAccess,
}));

vi.mock('../../../../lib/staff-session/deps', () => ({
  getStaffAdminDependencies: mocks.getStaffAdminDependencies,
}));

vi.mock('../../../../lib/i18n/locale', () => ({
  resolveLocale: async () => 'en-NG',
}));

vi.mock('../../../../lib/intake', () => ({
  buildIntakePorts: () => ({}),
}));

vi.mock('./_lib/flags', () => ({
  assistedIntakeEnabled: mocks.assistedIntakeEnabled,
}));

vi.mock('@odp/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/db')>();
  return {
    ...actual,
    createWardRepository: () => ({ getById: async () => null }),
    withTransaction: mocks.withTransaction,
  };
});

import { recordAssistedIntake } from './actions';

describe('recordAssistedIntake launch switch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readActionRequest.mockResolvedValue({
      correlation: { ok: true, correlationId: 'req_TEST1' },
      rateLimit: { limit: 30, remaining: 29, resetSeconds: 1_800_000_000 },
    });
    mocks.readStaffAccess.mockResolvedValue({
      kind: 'ready',
      staff: {
        id: 'stf_ORGANISER',
        fullName: 'B. Adeyemi',
        role: 'ward_organiser',
        secondFactorSatisfied: true,
        secondFactorEnrolled: true,
        authorisedWardIds: ['wrd_0001'],
      },
    });
    mocks.getStaffAdminDependencies.mockResolvedValue({
      database: { db: { marker: 'db' } },
      platform: {},
    });
    mocks.assistedIntakeEnabled.mockResolvedValue(false);
    mocks.withTransaction.mockRejectedValue(new Error('the write must not open a transaction'));
  });

  it('refuses an authorised organiser when the assisted-intake flag is off', async () => {
    const result = await recordAssistedIntake(new FormData());

    expect(result).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'ASSISTED_INTAKE_DISABLED',
    });
    expect(mocks.assistedIntakeEnabled).toHaveBeenCalledWith({ db: { marker: 'db' } });
    expect(mocks.withTransaction).not.toHaveBeenCalled();
  });
});
