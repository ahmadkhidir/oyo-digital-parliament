/**
 * The analytics sink a scheduled job emits through (`C-089`, `C-077` `analytics.emit`).
 *
 * The store is the durable one `@odp/db` exposes, so an event a job emits survives the process
 * exactly as a request's event does. Nothing is buffered here: a sink that swallowed a failed write
 * would let a run report `eventsEmitted` for events nobody stored, and `submission_overdue`
 * (`EVT-027`) is the ledger's own evidence that a submission was announced.
 *
 * The envelope is built and validated by the taxonomy's builder before it reaches this adapter, and
 * the store validates it again — a payload carrying a name, a telephone number or free text is
 * refused even if a caller bypassed the dispatcher.
 *
 * @module runtime/analytics
 */
import { createAnalyticsEventRepository, type Database } from '@odp/db';
import type { AnalyticsEmitRequest } from '@odp/domain';

import type { OverdueEventSink } from '../jobs/overdue-check/run.ts';

/**
 * Create the event sink bound to the primary database.
 *
 * @param db - The shared client.
 */
export function createAnalyticsEventSink(db: Database): OverdueEventSink {
  const store = createAnalyticsEventRepository(db);
  return {
    async emit(request: AnalyticsEmitRequest): Promise<void> {
      await store.emit(request);
    },
  };
}
