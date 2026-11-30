---
id: C-083
status: frozen
surface: job
entities: [Submission, Decision, Commitment]
---

# C-083: Twenty-one-day overdue check job

## Synopsis

**Auth:** Worker secret

**Surface:** Scheduled job `overdue-check`, daily at 06:00 Africa/Lagos

**Spec anchors:** FEAT-007, FEAT-008, EVT-027, `screens/09-public-ledger.md`

**Authority:** Finds every in-state submission with `status:"awaiting_decision"` whose `submittedAt` is more than twenty-one days before the run, emits `submission_overdue` once per submission per day, and invalidates the ledger and register cache so the entries appear without anyone adding them. Never publishes a decision and never edits a submission.

## Request

```json
{
  "job": "overdue-check",
  "runKey": "overdue-check:2026-11-19",
  "asOf": "2026-11-19T06:00:00Z",
  "dryRun": false
}
```

## Response 200

```json
{
  "job": "overdue-check",
  "runKey": "overdue-check:2026-11-19",
  "outcome": "completed",
  "overdueFound": 7,
  "newlyOverdue": 2,
  "eventsEmitted": 2,
  "cacheInvalidated": ["ledger", "commitment-register"],
  "durationMs": 4210
}
```

## Failure codes

`CONFLICT_ALREADY_DECIDED` with `cause:"RUN_KEY_ALREADY_COMPLETED"`, which returns the prior result unchanged. `SERVICE_DEGRADED` with `cause:"PRIMARY_STORE_UNAVAILABLE"`; the run is retried on the next scheduled tick and no partial invalidation is applied. `VALIDATION_FAILED` for a missing `runKey` or `asOf`.
