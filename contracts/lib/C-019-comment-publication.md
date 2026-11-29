---
id: C-019
status: frozen
surface: server-action
entities: [Comment, Submission, Member]
---

# C-019: Comment publication

## Synopsis

**Auth:** Member session

**Surface:** Server action `postComment` on `/s/{reference}`

**Spec anchors:** FEAT-006, FEAT-014, NFR-025, NFR-027, EVT-020, EVT-021, EVT-043, `screens/07-submission-detail.md`

**Authority:** Creates a Comment in `published`, `held_for_legal` or `removed` state. A routing label may be attached as `routingFlag`; it never changes status on its own and is never published. A thread that is locked accepts no comments.

## Request

```json
{
  "reference": "ODP-004821",
  "body": "The tender was never advertised in this ward, so how did the contractor get chosen?"
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "comment": {
      "id": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS",
      "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
      "authorId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "body": "The tender was never advertised in this ward, so how did the contractor get chosen?",
      "status": "published",
      "createdAt": "2026-11-18T10:12:00Z"
    },
    "routingFlagApplied": false
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T10:12:00Z" }
}
```

A comment classified `named_allegation` or declared by its author to name a person or company is created with `status:"held_for_legal"` and `legalReviewId` present; the author is told it is held. `routingFlag` is never returned to the public client.

## Failure codes

`VALIDATION_FAILED` with `fields:{"body":["REQUIRED","TOO_SHORT","TOO_LONG"]}`. `POLICY_VIOLATION` with `cause:"THREAD_LOCKED"` or `cause:"SUBMISSION_WITHDRAWN"`. `NOT_FOUND`. `RATE_LIMITED`. `WRITE_QUEUED` with the text preserved.
