---
id: C-086
status: frozen-revision-2
surface: job
entities: [Ward, Submission, Commitment, ReportCard]
---

# C-086: Cache pre-warming job

## Synopsis

**Auth:** Worker secret

**Surface:** Scheduled job `cache-prewarm`, every ten minutes

**Spec anchors:** NFR-001, NFR-002, NFR-003, NFR-010, `architecture.md` Reporting Service

**Authority:** Renders the five declared public record pages through the reporting boundary, so a pass verifies each surface still renders and reports which did. Never writes public content and never changes a figure; it only re-produces what the reporting boundary already produces. The read path owns the read cache and its invalidation on publication, so a pass never writes, refreshes or invalidates a cache entry.

## Request

```json
{ "job": "cache-prewarm", "runKey": "cache-prewarm:2026-11-19T10:10", "targets": ["record-home", "commitment-register:page:1", "ledger:2026-11", "ward-report:top-20", "report-card:latest"] }
```

## Response 200

```json
{
  "job": "cache-prewarm",
  "runKey": "cache-prewarm:2026-11-19T10:10",
  "outcome": "completed",
  "pagesRendered": 27,
  "pagesFailed": 0,
  "oldestRenderedAt": "2026-11-19T10:10:04Z"
}
```

## Failure codes

`CONFLICT_ALREADY_DECIDED` with `cause:"RUN_KEY_ALREADY_COMPLETED"` when the run key already completed; the pass performs no second render and its prior result is not recomputed. `SERVICE_DEGRADED` with `cause:"PRIMARY_STORE_UNAVAILABLE"` when no target could be rendered; the run reports `pagesSkipped`, and the read path keeps serving its last good cached pages. `SERVICE_DEGRADED` with `cause:"AUDIT_APPEND_FAILED"` when the pass cannot be written to the audit log, and with `cause:"RUN_LEDGER_UNAVAILABLE"` when the pages rendered but the run cannot be recorded; neither claims the run completed. `POLICY_VIOLATION` when a target would render a suppressed figure unsuppressed; that target is skipped and reported. `VALIDATION_FAILED` for an unknown target.
