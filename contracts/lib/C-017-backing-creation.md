---
id: C-017
status: frozen
surface: server-action
entities: [Backing, Submission, Member]
---

# C-017: Backing creation

## Synopsis

**Auth:** Member session

**Surface:** Server action `backSubmission` on `/s/{reference}`

**Spec anchors:** FEAT-005, FEAT-002, NFR-006, NFR-027, EVT-014, EVT-015, `screens/07-submission-detail.md`

**Authority:** Records one Backing for one member against one submission, capturing `identityStateAtBacking` and `wardIdAtBacking` at the moment of the write. Never allows a member to back the same submission twice and never allows an author to back their own.

## Request

```json
{ "reference": "ODP-004821", "identityStateAtBacking": "checked" }
```

`identityStateAtBacking` is advisory; the server stamps the authoritative value and ignores a mismatch.

## Response 201

```json
{
  "ok": true,
  "data": {
    "backing": {
      "id": "bkg_01J9Z7F1G3H5J7K9L1M3N5P7QR",
      "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
      "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "identityStateAtBacking": "checked",
      "wardIdAtBacking": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
      "state": "active",
      "createdAt": "2026-11-18T10:00:00Z"
    },
    "counts": { "backingCount": 55, "checkedBackingCount": 22, "countState": "published", "wardSpread": [{ "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM", "count": 31 }] }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T10:00:00Z" }
}
```

When the concentration rule in `C-085` fires, `countState` is `"under_review"` and the public count is held rather than the member rejected.

## Failure codes

`CONFLICT_DUPLICATE_BACKING` with `fields:{"submissionId":"ALREADY_SET"}`. `POLICY_VIOLATION` with `cause:"AUTHOR_CANNOT_BACK_OWN_SUBMISSION"`, `cause:"WARD_UNRESOLVED"`, or `cause:"SUBMISSION_WITHDRAWN"`. `NOT_FOUND`. `RATE_LIMITED` per account and per ward. `WRITE_QUEUED` when the primary store is unavailable.
