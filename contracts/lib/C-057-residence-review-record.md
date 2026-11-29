---
id: C-057
status: frozen
surface: server-action
entities: [ResidenceReview, Member, Ward]
---

# C-057: Residence review record

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `recordResidenceReview` on `/admin/wards/review`

**Spec anchors:** FEAT-001, EVT-005, EVT-047, `screens/19-ward-review-queue.md`

**Authority:** Records a ResidenceReview and, on `decision:"checked"`, moves the member from `registered` to `checked`. A rejection leaves the member `registered`, states what is missing, and records its reason in `notes`. Never changes the ward.

## Request

```json
{
  "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
  "method": "ward_confirmation",
  "decision": "checked",
  "notes": "Confirmed at the Agbowo ward meeting; the member's street is inside the ward boundary."
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "residenceReview": {
      "id": "rvd_01J9ZJ1K3L5M7N9P1Q3R5S7TUV",
      "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "reviewerId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "method": "ward_confirmation",
      "decision": "checked",
      "reviewedAt": "2026-11-19T11:00:00Z"
    },
    "member": { "identityState": "checked" },
    "backingsUpdated": 3
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-19T11:00:00Z" }
}
```

`notes` is required when `decision` is a rejection and optional on an acceptance; the screen marks the refusal reason as required and keeps it on a failed write. `backingsUpdated` counts existing Backing rows whose `identityStateAtBacking` the review now makes stale for display; the stored `identityStateAtBacking` on past backings is never rewritten, and only the member's current state changes.

## Failure codes

`VALIDATION_FAILED` with `fields` for `method` (`REQUIRED`, `ENUM_MISMATCH`), `decision` (`REQUIRED`, `ENUM_MISMATCH`), `notes` (`REQUIRED` for a rejection, `TOO_LONG` at 1000). `POLICY_VIOLATION` with `cause:"WARD_UNRESOLVED"`; a residence cannot be checked before the ward is recorded. `NOT_FOUND`. `FORBIDDEN_ROLE`.
