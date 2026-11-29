---
id: C-067
status: frozen
surface: server-action
entities: [DataRequest, Member]
---

# C-067: Data request resolution

## Synopsis

**Auth:** Staff session (operator)

**Surface:** Server action `resolveDataRequest` on `/admin/data-requests`

**Spec anchors:** FEAT-012, EVT-037, NFR-040, `screens/22-data-request-queue.md`

**Authority:** Moves a DataRequest to `in_progress`, `completed`, `deferred_for_legal_hold` or `refused`, recording the reason and, for an export, the file reference. Completion of a deletion anonymises the Member through the Identity and Access Service and leaves submissions in place marked as withdrawn by author. Every access to member data is logged.

## Request

```json
{
  "requestId": "drq_01J9ZE4J6K8L1M3N5P7Q9R1STU",
  "action": "defer",
  "outcomeReason": "One submission is under an open legal review.",
  "legalHoldNote": "Held for legal review, reference ODP-004821.",
  "legalHoldReviewAt": "2026-12-19T00:00:00Z",
  "fileReference": null
}
```

`action` is `start`, `complete`, `defer` or `refuse`. `legalHoldReviewAt` is required for `defer` and carries the date the hold will next be reviewed; it is absent for every other action.

## Response 200

```json
{
  "ok": true,
  "data": {
    "dataRequest": {
      "id": "drq_01J9ZE4J6K8L1M3N5P7Q9R1STU",
      "type": "deletion",
      "status": "deferred_for_legal_hold",
      "legalHoldNote": "Held for legal review, reference ODP-004821.",
      "legalHoldReviewAt": "2026-12-19T00:00:00Z",
      "outcomeReason": "One submission is under an open legal review.",
      "completedById": "stf_01J9Z4G3H5J7K9L1M3N5P7Q9RS",
      "completedAt": "2026-11-22T10:00:00Z"
    },
    "propagation": { "identityAnonymised": true, "analyticsTokenReplaced": true, "auditConfirmed": true, "heldSubmissionReference": "ODP-004821" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-22T10:00:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields` for `action` (`REQUIRED`, `ENUM_MISMATCH`), `outcomeReason` (`REQUIRED` for `defer`, `refuse` and `deletion` completion, `TOO_LONG`), `legalHoldNote` (`REQUIRED` for `defer`, `TOO_LONG` at 500), `legalHoldReviewAt` (`REQUIRED` for `defer`, `PATTERN_MISMATCH` when it is not a date-time), `fileReference` (`REQUIRED` for a completed `export`). `CONFLICT_ALREADY_DECIDED` when the request is already closed. `LEGAL_HOLD` with `cause:"DELETION_DEFERRED"` when a deletion is blocked by an open LegalReview; use `defer` and record the review date. `FORBIDDEN_ROLE`.
