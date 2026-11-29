'use server';

/**
 * The operator's flag change (`C-069`, `screens/26-admin-home.md` Flag switch).
 *
 * One write, named `setFeatureFlag`, posted from the panel on Admin Home. The action re-checks the
 * staff session, the operator role and the satisfied second factor itself rather than trusting the
 * layout, then hands the flag, the state and — for a model flag being turned on — the run that
 * authorises it to the domain rule. The domain decides; this file only carries the answer back.
 *
 * The outcome travels as a query token pair the panel renders, so a refusal never reads as a success
 * and no free text enters the URL.
 */
import { redirect } from 'next/navigation';
import { isFeatureFlagName, setFeatureFlag } from '@odp/domain';
import {
  actionRefusal,
  readActionRequest,
  type ActionFailureEnvelope,
} from '../../../../lib/http/rate-limit';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { readStaffAccess, staffCaller } from '../../../../lib/staff-session/session';
import { getFlagDependencies } from './deps';

/**
 * The panel's anchor, so a post returns the operator to the row they were reading.
 *
 * The flag name is a closed vocabulary rather than free text, but it still never rides in the URL: the
 * panel scrolls to its own heading and the changed row is marked by its state.
 */
const PANEL_ANCHOR = '#release-flags';

/** Reads one field from the form. */
function readField(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

/** Turns the posted switch value into the `C-069` boolean, or `undefined` when it is neither. */
function readEnabled(formData: FormData): boolean | undefined {
  const value = readField(formData, 'enabled');
  if (value === 'on') return true;
  if (value === 'off') return false;
  return undefined;
}

/** The query token for one refusal, from the `C-069` cause. */
function tokenFor(cause: string): string {
  switch (cause) {
    case 'MODEL_EVALUATION_MISSING_OR_FAILED':
      return 'no-evaluation';
    case 'MODEL_EVALUATION_NOT_FOUND':
      return 'evaluation-missing';
    case 'FEATURE_FLAG_NOT_FOUND':
      return 'flag-missing';
    case 'OPERATOR_REQUIRED':
    case 'SECOND_FACTOR_REQUIRED':
    case 'SECOND_FACTOR_NOT_ENROLLED':
    case 'MEMBER_SESSION_PRESENT':
      return 'forbidden';
    default:
      return 'error';
  }
}

/** Applies the submitted change and returns to the panel with the state it left. */
export async function setFeatureFlagAction(formData: FormData): Promise<void>;
export async function setFeatureFlagAction(
  formData: FormData,
): Promise<ActionFailureEnvelope | void> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    return actionRefusal(request.correlation, request.rateLimit) ?? undefined;
  }

  const access = await readStaffAccess();
  if (access.kind === 'signed_out') redirect('/staff/sign-in?ended=1');
  if (access.kind === 'challenge') redirect('/staff/2fa');
  if (access.kind === 'degraded' || access.staff.role !== 'operator') {
    redirect(`/admin?flag=forbidden${PANEL_ANCHOR}`);
  }

  const locale = await resolveLocale();
  const { ports } = await getFlagDependencies();
  const flag = readField(formData, 'flag');
  const evaluationId = readField(formData, 'modelEvaluationId');

  const result = await setFeatureFlag(staffCaller(access, locale), ports, {
    flag,
    // A switch that posted neither value reaches the rule as absent, which `C-069` reports as REQUIRED.
    enabled: readEnabled(formData) as boolean,
    ...(evaluationId === '' ? {} : { modelEvaluationId: evaluationId }),
  });

  // Two closed vocabularies travel back: the result token and the flag's own name. No threshold, staff
  // name or free text enters the URL.
  const name = isFeatureFlagName(flag) ? `&flag=${flag}` : '';
  if (result.ok) {
    redirect(`/admin?change=${result.enabled ? 'enabled' : 'disabled'}${name}${PANEL_ANCHOR}`);
  }
  redirect(`/admin?change=${tokenFor(result.cause)}${name}${PANEL_ANCHOR}`);
}
