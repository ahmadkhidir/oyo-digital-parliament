'use server';

/**
 * Screen 14's `C-058` server action (`FEAT-004`, `FEAT-015`, `screens/14-assisted-intake.md`).
 *
 * `recordAssistedIntake` re-resolves the staff session itself rather than trusting the page, checks
 * the ward-organiser role and second factor, re-validates every field at this boundary, and runs the
 * `@odp/domain`-composed publication inside one transaction so the member, consent, submission, legal
 * case, attachment move, audit and analytics commit together or not at all (`C-090`, `NFR-028`).
 * The idempotency key is `clientRecordId`; a double submit replays the recorded answer. Nothing a
 * resident typed enters a URL, a cache key, a log line or an event payload.
 */
import { createWardRepository, withTransaction } from '@odp/db';
import type { SubmissionFailure } from '@odp/domain';
import { readActionRequest, actionRefusal } from '../../../../lib/http/rate-limit';
import { newCorrelationId } from '../../../../lib/logging';
import { readStaffAccess } from '../../../../lib/staff-session/session';
import { getStaffAdminDependencies } from '../../../../lib/staff-session/deps';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { buildIntakePorts, type RecordAssistedIntakeInput, type RecordAssistedIntakeResult } from '../../../../lib/intake';
import { assistedIntakeEnabled } from './_lib/flags';

/** Builds the `C-058` caller from a satisfied ward-organiser session. */
async function intakeCaller(correlationId: string) {
  const access = await readStaffAccess();
  if (access.kind !== 'ready' || access.staff.role !== 'ward_organiser') return null;
  return {
    kind: 'staff' as const,
    staffId: access.staff.id,
    role: 'ward_organiser',
    secondFactorSatisfied: access.staff.secondFactorSatisfied && access.staff.secondFactorEnrolled,
    authorisedWardIds: access.staff.authorisedWardIds,
    correlationId,
  };
}

/** Reads the `C-058` form fields posted by screen 14. */
function readFormInput(formData: FormData): RecordAssistedIntakeInput | null {
  // The screen posts a complete JSON payload in one hidden field so nothing resident enters a URL.
  const raw = formData.get('payload');
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    const parsed = JSON.parse(raw) as RecordAssistedIntakeInput;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Records one assisted submission (`C-058`).
 *
 * Plain-form enhanced: the base submission works with scripting disabled; the client island adds
 * offline queue + capture but the action re-validates everything. A refusal returns the `C-001`
 * envelope with the resident's values preserved by the caller, never thrown.
 */
export async function recordAssistedIntake(formData: FormData): Promise<RecordAssistedIntakeResult | { readonly ok: false; readonly code: string; readonly cause: string; readonly message: string; readonly fields: Readonly<Record<string, string>> }> {
  const request = await readActionRequest();
  if (!request.correlation.ok) {
    const refusal = actionRefusal(request.correlation, request.rateLimit);
    const e = refusal?.error;
    return {
      ok: false,
      code: e?.code ?? 'VALIDATION_FAILED',
      cause: e?.cause ?? 'CORRELATION_ID_INVALID',
      message: e?.message ?? 'The correlation identifier is not in the contract’s form.',
      fields: e?.fields ?? {},
    };
  }
  const correlationId = request.correlation.correlationId ?? newCorrelationId();

  const caller = await intakeCaller(correlationId);
  if (caller === null) {
    const refusal: SubmissionFailure = { ok: false, code: 'FORBIDDEN_ROLE', cause: 'WARD_ORGANISER_REQUIRED', message: 'Assisted intake needs a satisfied ward organiser.', fields: {} };
    return refusal;
  }

  const dependencies = await getStaffAdminDependencies();
  if (!(await assistedIntakeEnabled(dependencies.database))) {
    return {
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'ASSISTED_INTAKE_DISABLED',
      message: 'Assisted intake is paused just now. Nothing was recorded.',
      fields: {},
    };
  }

  const input = readFormInput(formData);
  if (input === null) {
    return { ok: false, code: 'VALIDATION_FAILED', cause: 'INTAKE_INVALID', message: 'The intake could not be read. Nothing was recorded.', fields: {} };
  }

  const locale = await resolveLocale();
  const wardNames = createWardRepository(dependencies.database.db);
  const readWardName = async (wardId: string): Promise<string | null> => {
    try {
      const ward = await wardNames.getById(wardId);
      return ward?.name ?? null;
    } catch { return null; }
  };

  // Re-validate at the boundary even though the screen validated (`C-058`, `apps/web` discipline).
  try {
    return await withTransaction(async (scope) => {
      const ports = buildIntakePorts(scope, dependencies.platform, { actorId: caller.staffId, locale, correlationId });
      const { recordAssistedIntake } = await import('../../../../lib/intake/publish');
      const result = await recordAssistedIntake(caller, ports, input, readWardName);
      // a refusal aborts the transaction so nothing partial commits (`C-090`, `NFR-028`).
      if (!result.ok) throw new Refused(result);
      return result;
    }, dependencies.database.db);
  } catch (error) {
    if (error instanceof Refused) return error.result as RecordAssistedIntakeResult;
    // A write the primary store refused rolls back; `C-058` `WRITE_QUEUED`/`SERVICE_DEGRADED`.
    return { ok: false, code: 'SERVICE_DEGRADED', cause: 'PRIMARY_WRITE_UNAVAILABLE', message: 'The submission could not be recorded. Nothing was published; retry.', fields: {} };
  }
}

/** Carries a `C-001` refusal out of the transaction so the database rolls back partial writes. */
class Refused {
  readonly result: unknown;
  constructor(result: unknown) {
    this.result = result;
  }
}
