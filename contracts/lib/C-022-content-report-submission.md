---
id: C-022
status: frozen
surface: server-action
entities: [LegalReview, Comment, Submission, Member]
---

# C-022: Content report submission

## Synopsis

**Auth:** Member session

**Surface:** Server action `reportContent` on `/s/{reference}`

**Spec anchors:** FEAT-014, NFR-043, EVT-043, `screens/07-submission-detail.md`, `operations.md` Moderation & Abuse

**Authority:** Raises a LegalReview in `open`. A report never changes the submission's or comment's status, visibility or count on its own; only `C-054` decides.

## Request

```json
{
  "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
  "commentId": null,
  "reason": "This names a company and accuses it of fraud."
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "legalReview": {
      "id": "lrv_01J9Z7J7K9L1M3N5P7Q9R1S3TU",
      "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
      "commentId": null,
      "requestedById": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "reason": "This names a company and accuses it of fraud.",
      "status": "open",
      "requestedAt": "2026-11-18T10:40:00Z"
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T10:40:00Z" }
}
```

Exactly one of `submissionId` or `commentId` is set. A duplicate report from the same member for the same item returns the existing open case with `201` and `meta.idempotentReplay:true`.

## Failure codes

`VALIDATION_FAILED` with `fields:{"reason":["REQUIRED","TOO_LONG"],"submissionId":"EXACTLY_ONE_OF","commentId":"EXACTLY_ONE_OF"}`. `NOT_FOUND`. `RATE_LIMITED`. `LEGAL_HOLD` when a case is already open for the item (`cause:"CASE_ALREADY_OPEN"`, `meta.existingLegalReviewId` returned).
