---
id: C-086
status: frozen
surface: job
entities: [Ward, Submission, Commitment, ReportCard]
---

# C-086: Cache pre-warming job

## Synopsis

**Auth:** Worker secret

**Surface:** Scheduled job `cache-prewarm`, every ten minutes

**Spec anchors:** NFR-001, NFR-002, NFR-003, NFR-010, `architecture.md` Reporting Service

**Authority:** Renders and caches the public record pages most likely to be read, so a resident reads a commitment without waiting on an application bundle and the record stays readable during degradation. Never writes public content and never changes a figure; it only re-renders what the reporting boundary already produces.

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
  "oldestRenderedAt": "2026-11-19T10:10:04Z",
  "bytesWritten": 1843200
}
```

## Failure codes

`SERVICE_DEGRADED` with `cause:"PRIMARY_STORE_UNAVAILABLE"`; the job leaves the existing cache untouched so the last good pages keep serving, and reports `pagesSkipped`. `POLICY_VIOLATION` when a target would render a suppressed figure unsuppressed; that target is skipped and reported. `VALIDATION_FAILED` for an unknown target.
