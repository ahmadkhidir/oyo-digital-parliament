/**
 * The small pieces every reporting read shares.
 *
 * None of these is a use case. They exist so the register, the ledger and the search report a refused
 * query and an unavailable store the same way (`C-001`), and so the three reads agree about what a
 * field-level refusal looks like.
 */
import { reportingFailure, type ReportingFailure } from './entities.ts';
import type { Reading } from './policies.ts';

/** Collects the failed readings into the `C-001` `fields` map. */
export function fieldsOf(
  readings: readonly Reading<unknown>[],
): Record<string, ReportingFailure['fields'][string]> {
  const fields: Record<string, ReportingFailure['fields'][string]> = {};
  for (const reading of readings) {
    if (!reading.ok) fields[reading.field] = reading.reason;
  }
  return fields;
}

/** True when every reading succeeded. */
export function allRead(readings: readonly Reading<unknown>[]): boolean {
  return readings.every((reading) => reading.ok);
}

/** A refused query, with the fields that failed. */
export function queryFailure(
  cause: string,
  message: string,
  readings: readonly Reading<unknown>[],
): ReportingFailure {
  return reportingFailure('VALIDATION_FAILED', cause, message, fieldsOf(readings));
}

/**
 * A refusal for a store that did not answer.
 *
 * `asAt` travels with it where the caller may still show the last figure it rendered, because `C-024`
 * and `C-025` never let a stale total appear without its date.
 */
export function storeUnavailable(
  cause: string,
  message: string,
  asAt: string,
): ReportingFailure {
  return reportingFailure('SERVICE_DEGRADED', cause, message, {}, { asAt });
}

/** A ward the caller filtered on that the record does not hold (`C-024`, `C-025`). */
export function wardNotFound(): ReportingFailure {
  return reportingFailure('NOT_FOUND', 'WARD_NOT_FOUND', 'That ward does not exist.');
}
