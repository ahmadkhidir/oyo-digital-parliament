---
id: C-035
status: frozen
surface: server-action
entities: [DataRequest, Member]
---

# C-035: Data request creation

## Synopsis

**Auth:** Member session

**Surface:** Server action `createDataRequest` on `/me`

**Spec anchors:** FEAT-012, NFR-040, EVT-036, `screens/13-my-record.md`, `screens/22-data-request-queue.md`

**Authority:** Creates a DataRequest in `received`. Never performs the request itself. A deletion request against an item under legal hold is deferred, not refused silently.

## Request

```json
{ "type": "deletion" }
```

The request carries its type and nothing else. `DataRequest` has no field for the member's own words, so the action collects none and the queue receives no free text; the outcome an operator records later lives in `outcomeReason`, and a deferral under legal hold lives in `legalHoldNote`. No column is added for a creation-time note.

## Response 201

```json
{
  "ok": true,
  "data": {
    "dataRequest": {
      "id": "drq_01J9ZE4J6K8L1M3N5P7Q9R1STU",
      "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "type": "deletion",
      "status": "received",
      "requestedAt": "2026-11-21T07:20:00Z"
    },
    "dueAt": "2026-12-21T07:20:00Z",
    "legalHoldDetected": false,
    "legalHoldReviewAt": null
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-21T07:20:00Z" }
}
```

`dueAt` is seven days for `access` and `correction`, thirty days for `export` and `deletion`. When a legal hold applies, `legalHoldDetected` is `true`, `legalHoldReviewAt` carries the date the hold will next be reviewed, the request is still created, and the member is told when the hold will be reviewed.

## Failure codes

`VALIDATION_FAILED` with `fields:{"type":["REQUIRED","ENUM_MISMATCH"]}`. `CONFLICT_ALREADY_DECIDED` with `cause:"DUPLICATE_EXPORT_REQUEST"` when an export is already open; the existing request id is returned in `meta.existingDataRequestId`. `RATE_LIMITED`. `WRITE_QUEUED`.
