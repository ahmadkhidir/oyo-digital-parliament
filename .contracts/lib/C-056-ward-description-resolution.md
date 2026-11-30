---
id: C-056
status: frozen
surface: server-action
entities: [WardDescriptionReview, Member, Ward]
---

# C-056: Ward description resolution

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `resolveWardDescription` on `/admin/wards/review`

**Spec anchors:** FEAT-002, EVT-009, `screens/19-ward-review-queue.md`

**Authority:** Resolves a queued description to one ward, or rejects it with a reason. On resolution, sets `Member.wardId` and `Member.wardStatus` for the member and moves that member's unresolved in-state submissions to the same ward without changing a word of their text. Never moves a submission that already carries a ward, and never gives a ward to an out-of-area submission.

## Request (resolved)

```json
{
  "reviewId": "wdr_01J9Z7A3B5C7D9E1F3G5H7J9KM",
  "status": "resolved",
  "resolvedWardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
  "rejectionReason": null
}
```

## Request (rejected)

```json
{
  "reviewId": "wdr_01J9Z7A3B5C7D9E1F3G5H7J9KM",
  "status": "rejected",
  "resolvedWardId": null,
  "rejectionReason": "The description names two different areas; please name the nearest school or market."
}
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "wardDescriptionReview": { "id": "wdr_01J9Z7A3B5C7D9E1F3G5H7J9KM", "status": "resolved", "resolvedWardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM", "reviewerId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP", "resolvedAt": "2026-11-19T10:30:00Z" },
    "member": { "id": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA", "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM", "wardStatus": "resolved" },
    "submissionsMoved": ["ODP-004812"],
    "submissionsUnchanged": 2
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-19T10:30:00Z" }
}
```

`submissionsMoved` lists the references the resolution placed on the ward. `submissionsUnchanged` counts the member's submissions that already carried a ward at the moment of resolution and were therefore left where they were. The two fields count different sets: a submission appears in one or the other, never in both. On a move the only fields written are `wardId` and `wardStatus`; the text, the `status` and the `submittedAt` stay exactly as the author left them. On a rejection nothing moves, `submissionsMoved` is empty and `submissionsUnchanged` still counts what the member already had.

## Failure codes

`VALIDATION_FAILED` with `fields` for `status` (`REQUIRED`, `ENUM_MISMATCH`), `resolvedWardId` (`REQUIRED` for `resolved`, `NOT_FOUND`), `rejectionReason` (`REQUIRED` for `rejected`, `TOO_LONG` at 500). `CONFLICT_ALREADY_DECIDED` when the description is already resolved or rejected. `POLICY_VIOLATION` with `cause:"MEMBER_ACCOUNT_DELETED"`; the review may then only be rejected. `FORBIDDEN_ROLE`.
