---
id: C-021
status: frozen
surface: server-action
entities: [Appeal, Comment, Member]
---

# C-021: Appeal submission

## Synopsis

**Auth:** Member session

**Surface:** Server action `appealRemoval` on `/s/{reference}`

**Spec anchors:** FEAT-011, FEAT-006, EVT-025, `screens/07-submission-detail.md`

**Authority:** Creates an Appeal in `open` and queues it to the external reviewer. Never restores the comment and never decides the case.

## Request

```json
{
  "commentId": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS",
  "reason": "The comment criticises the contractor selection and names no person; rule R-02 does not apply."
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "appeal": {
      "id": "apl_01J9Z7H5J7K9L1M3N5P7Q9R1ST",
      "commentId": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS",
      "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "reason": "The comment criticises the contractor selection and names no person; rule R-02 does not apply.",
      "status": "open",
      "createdAt": "2026-11-18T10:30:00Z"
    },
    "decisionDueAt": "2026-11-23T10:30:00Z"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T10:30:00Z" }
}
```

## Failure codes

`FORBIDDEN_ROLE` when the caller is not the comment's author. `POLICY_VIOLATION` with `cause:"COMMENT_NOT_REMOVED"`. `CONFLICT_ALREADY_DECIDED` when an appeal for this removal is already `upheld` or `reversed`. `VALIDATION_FAILED` with `fields:{"reason":["REQUIRED","TOO_LONG"]}`. `NOT_FOUND`.
