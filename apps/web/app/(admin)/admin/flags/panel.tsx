/**
 * The release flag panel (`C-069`, `screens/26-admin-home.md` Flag panel).
 *
 * It renders the live state of the seven flags `release.md` declares, for the operator alone: each
 * flag's state, the capability it gates, the evaluation that authorised an enabled model flag, the
 * judged bar a disabled one still has to clear, the fallback in force meanwhile, and who last changed
 * it. Disabling is offered in every state and is never withheld.
 *
 * The list read runs in this async component so the route can render the panel's own loading skeleton
 * while the rest of the landing is already readable.
 */
import { Notice, focusRingClasses } from '@odp/ui';
import {
  isFeatureFlagName,
  readFeatureFlags,
  type FeatureFlagName,
  type IdentityCaller,
} from '@odp/domain';
import { OfflineNote } from '../../../(entry)/join/_shared/offline';
import { getMessages, type Messages } from '../../../../messages';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { getFlagDependencies } from './deps';
import { setFeatureFlagAction } from './actions';
import { FlagSwitch } from './flag-switch';

/** The one outcome a change left behind for this render. */
export type FlagPanelOutcome =
  | { readonly kind: 'changed'; readonly enabled: boolean; readonly name?: FeatureFlagName }
  | {
      readonly kind: 'failed';
      readonly token:
        'no-evaluation' | 'evaluation-missing' | 'flag-missing' | 'forbidden' | 'error';
      readonly name?: FeatureFlagName;
    }
  | null;

/**
 * Reads the outcome the action's redirect carries.
 *
 * Two closed vocabularies travel and nothing else: the result token and, when it is one of the seven,
 * the flag's own name. No threshold, staff name or free text enters the URL.
 */
export function flagPanelOutcome(
  query: Readonly<Record<string, string | string[] | undefined>>,
): FlagPanelOutcome {
  const rawName = query['flag'];
  const name = isFeatureFlagName(rawName) ? rawName : undefined;
  const withName = name === undefined ? {} : { name };

  const token = query['change'];
  if (token === 'enabled') return { kind: 'changed', enabled: true, ...withName };
  if (token === 'disabled') return { kind: 'changed', enabled: false, ...withName };
  switch (token) {
    case 'no-evaluation':
    case 'evaluation-missing':
    case 'flag-missing':
    case 'forbidden':
    case 'error':
      return { kind: 'failed', token, ...withName };
    default:
      return null;
  }
}

export interface FlagPanelProps {
  readonly caller: IdentityCaller;
  readonly outcome: FlagPanelOutcome;
}

/** The failure sentence for one refused change. */
function failureOf(
  outcome: FlagPanelOutcome,
  copy: Messages['staff']['admin']['flags'],
): string | null {
  if (outcome?.kind !== 'failed') return null;
  switch (outcome.token) {
    case 'no-evaluation':
      return copy.failures.noEvaluation;
    case 'evaluation-missing':
      return copy.failures.evaluationMissing;
    case 'flag-missing':
      return copy.failures.flagMissing;
    case 'forbidden':
      return copy.failures.forbidden;
    case 'error':
      return copy.failures.generic;
  }
}

/** The panel, reading its own list through the flag store. */
export async function FlagPanel({ caller, outcome }: FlagPanelProps) {
  const locale = await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.staff.admin.flags;
  const { ports } = await getFlagDependencies();
  const flags = await readFeatureFlags(caller, ports);

  const date = (value: string): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  const percent = (value: number): string =>
    new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(value);

  const failure = failureOf(outcome, copy);

  return (
    <section
      id="release-flags"
      aria-labelledby="release-flags-heading"
      className="flex scroll-mt-xl flex-col gap-md border-t border-border pt-lg"
    >
      <div className="flex flex-col gap-xs">
        <h2 id="release-flags-heading" className="font-display text-h2 text-text-primary">
          {messages.staff.admin.flagsHeading}
        </h2>
        <p className="max-w-prose text-body text-text-secondary">
          {messages.staff.admin.flagsBody}
        </p>
      </div>

      {outcome?.kind === 'changed' ? (
        <Notice role="status" tone="success">
          {(outcome.enabled ? copy.enabledNotice : copy.disabledNotice).replace(
            '{flag}',
            outcome.name === undefined ? '' : copy.labels[outcome.name],
          )}
        </Notice>
      ) : null}
      {failure === null ? null : (
        <Notice role="alert" tone="error">
          {failure}
        </Notice>
      )}

      <OfflineNote message={copy.offline} />

      {!flags.ok ? (
        <div className="flex flex-col gap-sm">
          <Notice role="alert" tone="error" title={copy.errorHeading}>
            {copy.errorBody}
          </Notice>
          <a
            href="/admin#release-flags"
            className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
          >
            {copy.retry}
          </a>
        </div>
      ) : flags.flags.length === 0 ? (
        <Notice role="status" tone="info" title={copy.empty}>
          {copy.emptyBody}
        </Notice>
      ) : (
        <ul className="flex flex-col divide-y divide-border border-y border-border">
          {flags.flags.map((flag) => {
            // A model flag with no authorising run, or one whose run is gone, cannot be turned on; the
            // reason is stated beside the switch and the row is shown as the gap it is.
            const blockedReason =
              !flag.enabled && flag.judgedBar !== undefined
                ? flag.modelEvaluation === undefined
                  ? copy.noEvaluation
                  : undefined
                : undefined;
            return (
              <li
                key={flag.id}
                className="flex flex-col gap-sm px-sm py-md tablet:flex-row tablet:items-start tablet:justify-between"
              >
                <div className="flex max-w-prose flex-col gap-xs">
                  <div className="flex flex-wrap items-baseline gap-sm">
                    <h3 className="font-display text-h3 text-text-primary">
                      {copy.labels[flag.name]}
                    </h3>
                    <span
                      className={
                        flag.enabled
                          ? 'rounded-sm border border-success-500 px-xs text-caption text-success-700'
                          : 'rounded-sm border border-border px-xs text-caption text-text-secondary'
                      }
                    >
                      {flag.enabled ? copy.on : copy.off}
                    </span>
                    <code className="text-caption text-text-secondary">{flag.name}</code>
                  </div>

                  {flag.brokenAuthorisation === true ? (
                    <Notice role="alert" tone="error">
                      {copy.brokenAuthorisation}
                    </Notice>
                  ) : null}

                  <dl className="grid grid-cols-1 gap-xs text-small tablet:grid-cols-2">
                    {flag.capability === undefined ? null : (
                      <div>
                        <dt className="text-text-secondary">{copy.capabilityLabel}</dt>
                        <dd className="text-text-primary">{copy.capabilities[flag.capability]}</dd>
                      </div>
                    )}
                    {flag.modelVersion === undefined ? null : (
                      <div>
                        <dt className="text-text-secondary">{copy.versionLabel}</dt>
                        <dd className="text-text-primary">{flag.modelVersion}</dd>
                      </div>
                    )}
                    {flag.modelEvaluation === undefined ? null : (
                      <div className="tablet:col-span-2">
                        <dt className="text-text-secondary">{copy.evaluationLabel}</dt>
                        <dd className="text-text-primary">
                          {copy.evaluationLine
                            .replace('{result}', percent(flag.modelEvaluation.result))
                            .replace('{threshold}', percent(flag.modelEvaluation.threshold))
                            .replace('{date}', date(flag.modelEvaluation.runAt))}
                        </dd>
                      </div>
                    )}
                    {!flag.enabled && flag.judgedBar !== undefined ? (
                      <div className="tablet:col-span-2">
                        <dt className="text-text-secondary">{copy.judgedBarLabel}</dt>
                        <dd className="text-text-primary">
                          {copy.thresholdLine
                            .replace('{threshold}', percent(flag.judgedBar.threshold))
                            .replace('{anchor}', flag.judgedBar.anchor)}
                        </dd>
                      </div>
                    ) : null}
                    <div className="tablet:col-span-2">
                      <dt className="text-text-secondary">{copy.fallbackLabel}</dt>
                      <dd className="text-text-primary">{copy.fallbacks[flag.name]}</dd>
                    </div>
                    <div className="tablet:col-span-2">
                      <dt className="text-text-secondary">{copy.lastChangeLabel}</dt>
                      <dd className="text-text-primary">
                        {flag.lastChangedBy === undefined || flag.lastChangedAt === undefined ? (
                          copy.launchState
                        ) : (
                          <span className="flex flex-wrap gap-sm">
                            <span>{flag.lastChangedBy.fullName}</span>
                            <span>{date(flag.lastChangedAt)}</span>
                          </span>
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>

                <FlagSwitch
                  action={setFeatureFlagAction}
                  flag={flag.name}
                  label={copy.labels[flag.name]}
                  enabled={flag.enabled}
                  fallback={copy.fallbacks[flag.name]}
                  {...(flag.modelEvaluation === undefined
                    ? {}
                    : { modelEvaluationId: flag.modelEvaluation.id })}
                  {...(blockedReason === undefined ? {} : { blockedReason })}
                  copy={{
                    switchOn: copy.switchOn,
                    switchOff: copy.switchOff,
                    switching: copy.switching,
                    confirmHeadingOn: copy.confirmHeadingOn,
                    confirmBodyOn: copy.confirmBodyOn,
                    confirmHeadingOff: copy.confirmHeadingOff,
                    confirmBodyOff: copy.confirmBodyOff,
                    confirm: copy.confirm,
                    cancel: copy.cancel,
                    offline: copy.offline,
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
