---
id: C-085
status: frozen
surface: job
entities: [Backing, Submission]
---

# C-085: Backing anomaly review job

## Synopsis

**Auth:** Worker secret

**Surface:** Scheduled job `backing-anomaly-review`, hourly at :15

**Spec anchors:** FEAT-005, NFR-027, EVT-017, `screens/07-submission-detail.md`

**Authority:** Detects concentrated backing and voids individual backings when the pattern is confirmed. Holds the published count as `under_review` while a case is open. Never rejects the members and never removes a submission. The concentrated-backing rule: more than fifty backings from accounts created in the last seven days on one submission in one day holds the count pending review; sudden concentrated backing from one ward marks the submission for anomaly review.

## Request

```json
{ "job": "backing-anomaly-review", "runKey": "backing-anomaly:2026-11-19T10:15", "window": "PT1H", "asOf": "2026-11-19T10:15:00Z" }
```

## Response 200

```json
{
  "job": "backing-anomaly-review",
  "runKey": "backing-anomaly:2026-11-19T10:15",
  "outcome": "completed",
  "submissionsFlagged": 2,
  "countsHeld": 2,
  "backingsVoided": 0,
  "casesOpened": 2,
  "eventsEmitted": 0
}
```

A voided backing sets `Backing.state:"voided"`, emits `backing_voided` with a `reasonCode`, and requires a recorded reviewer. Holding a count never changes any backing's state.

## Failure codes

`CONFLICT_ALREADY_DECIDED` with `cause:"WINDOW_ALREADY_PROCESSED"`. `SERVICE_DEGRADED` with `cause:"SUBMISSION_STORE_UNAVAILABLE"`; the window is retried and no count is released. `VALIDATION_FAILED` for a missing window or run key.
