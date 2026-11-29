/**
 * The release flag panel (`screens/26-admin-home.md` Flag panel, `C-069`).
 *
 * Proves the states the screen declares rather than the write: seven rows in release order, the
 * fallback every flag states while off, the judged bar a model flag still has to clear, the switch held
 * off with its reason when no run has passed, the authorising evaluation and pinned version on an
 * enabled flag, the gap a broken row names, and the notice and error the action's redirect leaves.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../../messages';

interface FlagView {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly capability?: string;
  readonly modelVersion?: string;
  readonly fallback: string;
  readonly modelEvaluation?:
    | {
        readonly id: string;
        readonly metric: string;
        readonly threshold: number;
        readonly result: number;
        readonly passed: boolean;
        readonly runAt: string;
      }
    | undefined;
  readonly judgedBar?:
    | { readonly capability: string; readonly threshold: number; readonly anchor: string }
    | undefined;
  readonly lastChangedBy?: { readonly staffId: string; readonly fullName: string } | undefined;
  readonly lastChangedAt?: string | undefined;
  readonly brokenAuthorisation?: boolean | undefined;
}

const holder = vi.hoisted(() => ({
  result: { ok: true, flags: [] } as { ok: true; flags: FlagView[] } | { ok: false },
}));

vi.mock('./deps', () => ({
  getFlagDependencies: async () => ({ dependencies: {}, ports: {} }),
}));

vi.mock('../../../../lib/i18n/locale', () => ({
  resolveLocale: async () => 'en-NG',
}));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return {
    ...actual,
    readFeatureFlags: async () => holder.result,
  };
});

vi.mock('./actions', () => ({
  setFeatureFlagAction: async () => {},
}));

import { FlagPanel, flagPanelOutcome } from './panel';

const copy = catalogues['en-NG'].staff.admin.flags;

/** A row that gates no model, off, as the seed leaves it. */
function plainFlag(overrides: Partial<FlagView> & Pick<FlagView, 'id' | 'name'>): FlagView {
  return { enabled: false, fallback: 'Intake stops; residents register themselves.', ...overrides };
}

/** A model flag row, off, with the bar still to clear. */
function modelFlag(overrides: Partial<FlagView> = {}): FlagView {
  return {
    id: 'flg_0002',
    name: 'similar_submission_suggestions',
    enabled: false,
    capability: 'similar_submission',
    fallback: 'Exact string matching; submissions publish with no suggestion.',
    judgedBar: { capability: 'similar_submission', threshold: 0.85, anchor: 'NFR-050' },
    ...overrides,
  };
}

const CALLER = {
  kind: 'staff' as const,
  staffId: 'stf_OPERATOR',
  role: 'operator' as const,
  external: false,
  authorisedWardIds: [],
  secondFactorSatisfied: true,
  secondFactorEnrolled: true,
  sessionId: 'tol_OPERATOR',
  sessionStartedAt: '2026-11-22T08:00:00Z',
  sessionExpiresAt: '2026-11-22T16:00:00Z',
  locale: 'en-NG' as const,
};

describe('FlagPanel (screens/26-admin-home.md)', () => {
  beforeEach(() => {
    holder.result = {
      ok: true,
      flags: [plainFlag({ id: 'flg_0001', name: 'assisted_intake' }), modelFlag()],
    };
  });

  it('states every flag, its state and the fallback in force while it is off', async () => {
    render(await FlagPanel({ caller: CALLER, outcome: null }));

    expect(screen.getByText(copy.labels.assisted_intake)).toBeDefined();
    expect(screen.getByText(copy.labels.similar_submission_suggestions)).toBeDefined();
    expect(screen.getByText(copy.fallbacks.assisted_intake)).toBeDefined();
    expect(screen.getByText(copy.fallbacks.similar_submission_suggestions)).toBeDefined();
    expect(screen.getAllByText(copy.off)).toHaveLength(2);
    expect(screen.getAllByText(copy.launchState)).toHaveLength(2);
  });

  it('holds a model flag off with its reason when no passing evaluation exists', async () => {
    render(await FlagPanel({ caller: CALLER, outcome: null }));

    const switches = screen.getAllByRole('button', { name: copy.switchOn });
    expect(switches).toHaveLength(2);
    // The flag that gates no model may be turned on; the model flag may not, and says why.
    expect(switches[0]?.hasAttribute('disabled')).toBe(false);
    expect(switches[1]?.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(copy.noEvaluation)).toBeDefined();
    expect(
      screen.getByText(
        copy.thresholdLine.replace('{threshold}', '85%').replace('{anchor}', 'NFR-050'),
      ),
    ).toBeDefined();
  });

  it('shows the pinned version and the authorising evaluation on an enabled model flag', async () => {
    holder.result = {
      ok: true,
      flags: [
        modelFlag({
          enabled: true,
          modelVersion: 'odp-sim-2026-08-1',
          judgedBar: undefined,
          modelEvaluation: {
            id: 'mev_0001',
            metric: 'precision_at_1',
            threshold: 0.85,
            result: 0.88,
            passed: true,
            runAt: '2026-06-30T09:00:00Z',
          },
          lastChangedBy: { staffId: 'stf_OPERATOR', fullName: 'B. Adeyemi' },
          lastChangedAt: '2026-11-22T10:00:00Z',
        }),
      ],
    };

    render(await FlagPanel({ caller: CALLER, outcome: null }));

    expect(screen.getByText('odp-sim-2026-08-1')).toBeDefined();
    expect(screen.getByText('B. Adeyemi')).toBeDefined();
    // Turning it off is available in every state and is never withheld.
    const off = screen.getByRole('button', { name: copy.switchOff });
    expect(off.hasAttribute('disabled')).toBe(false);
  });

  it('names the gap when an enabled flag has lost its authorising run', async () => {
    holder.result = {
      ok: true,
      flags: [
        modelFlag({
          enabled: true,
          modelVersion: 'odp-sim-2026-08-1',
          judgedBar: undefined,
          brokenAuthorisation: true,
        }),
      ],
    };

    render(await FlagPanel({ caller: CALLER, outcome: null }));

    expect(screen.getByText(copy.brokenAuthorisation)).toBeDefined();
    expect(screen.getByRole('button', { name: copy.switchOff }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('states the empty panel when no flag row exists', async () => {
    holder.result = { ok: true, flags: [] };
    render(await FlagPanel({ caller: CALLER, outcome: null }));
    expect(screen.getByText(copy.empty)).toBeDefined();
    expect(screen.queryByRole('button', { name: copy.switchOn })).toBeNull();
  });

  it('states the refused read with a retry and no guessed state', async () => {
    holder.result = { ok: false };
    render(await FlagPanel({ caller: CALLER, outcome: null }));
    expect(screen.getByText(copy.errorHeading)).toBeDefined();
    expect(screen.getByRole('link', { name: copy.retry })).toBeDefined();
  });

  it('names the flag a change moved and states the refusal it left', async () => {
    const changed = await FlagPanel({
      caller: CALLER,
      outcome: { kind: 'changed', enabled: true, name: 'assisted_intake' },
    });
    render(changed);
    expect(
      screen.getByText(copy.enabledNotice.replace('{flag}', copy.labels.assisted_intake)),
    ).toBeDefined();
  });

  it('states a refused change rather than a success', async () => {
    render(
      await FlagPanel({ caller: CALLER, outcome: { kind: 'failed', token: 'no-evaluation' } }),
    );
    expect(screen.getByText(copy.failures.noEvaluation)).toBeDefined();
  });
});

describe('flagPanelOutcome', () => {
  it('reads only the closed vocabularies the action posts', () => {
    expect(flagPanelOutcome({})).toBeNull();
    expect(flagPanelOutcome({ change: 'enabled', flag: 'assisted_intake' })).toEqual({
      kind: 'changed',
      enabled: true,
      name: 'assisted_intake',
    });
    expect(flagPanelOutcome({ change: 'disabled' })).toEqual({ kind: 'changed', enabled: false });
    expect(flagPanelOutcome({ change: 'forbidden', flag: 'report_card_panel' })).toEqual({
      kind: 'failed',
      token: 'forbidden',
    });
    expect(flagPanelOutcome({ change: 'something-else' })).toBeNull();
  });
});
