---
id: C-083
status: frozen-revision-1
surface: job
entities: [Submission, Decision, Commitment]
---

# C-083: Twenty-one-day overdue check job

## Synopsis

**Auth:** Worker secret

**Surface:** Scheduled job `overdue-check`, daily at 06:00 Africa/Lagos

**Spec anchors:** FEAT-007, FEAT-008, EVT-027, `screens/09-public-ledger.md`

**Authority:** Finds every in-state submission with `status:"awaiting_decision"` whose `submittedAt` is more than twenty-one days before the run, emits `submission_overdue` once per submission per day, and invalidates the ledger and register cache so the entries appear without anyone adding them. Never publishes a decision and never edits a submission. `eventsEmitted` counts every overdue submission the run announced, while `newlyOverdue` counts only those that crossed the twenty-one-day threshold on this run, so the two counts answer different questions.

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
  "eventsEmitted": 7,
  "cacheInvalidated": ["ledger", "commitment-register"],
  "durationMs": 4210
}
```

## Failure codes

`CONFLICT_ALREADY_DECIDED` with `cause:"RUN_KEY_ALREADY_COMPLETED"`, which returns the prior result unchanged and announces nothing. `SERVICE_DEGRADED` with `cause:"PRIMARY_STORE_UNAVAILABLE"`; the run is retried on the next scheduled tick and no partial invalidation is applied. A run key already claimed by an earlier attempt that did not complete answers the same `SERVICE_DEGRADED` with `cause:"PRIMARY_STORE_UNAVAILABLE"` and emits nothing, because that attempt may already have written events for the key; the next scheduled tick runs under the next day's key. `VALIDATION_FAILED` for a missing `runKey` or `asOf`.
