---
id: C-011
status: frozen
surface: server-action
entities: [Member, Ward, WardDescriptionReview]
---

# C-011: Ward confirmation and unresolved queueing

## Synopsis

**Auth:** Member session

**Surface:** Server action `confirmWard` on `/join/ward`

**Spec anchors:** FEAT-002, EVT-007, EVT-008, `screens/05-ward-confirmation.md`, `screens/13-my-record.md`

**Authority:** Writes `Member.wardId` and `Member.wardStatus` on the caller's own record. When no candidate is accepted, writes a `queued` WardDescriptionReview and leaves a member who has no recorded ward `unresolved`. Never moves an existing submission.

## Request (candidate confirmed)

```json
{
  "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
  "description": "Behind Agbowo market, near the express",
  "localGovernmentArea": "Ibadan North",
  "confirmedWardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
  "confirmedRank": 1
}
```

## Request (none of these)

```json
{
  "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
  "description": "After the old cocoa shed, before the river",
  "localGovernmentArea": "Ibadan North",
  "confirmedWardId": null,
  "noneOfThese": true
}
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "member": { "id": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA", "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM", "wardStatus": "resolved" },
    "wardDescriptionReview": null,
    "nextScreen": "/"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:20:00Z" }
}
```

The unresolved branch returns `200` with `member.wardStatus:"unresolved"`, `member.wardId` absent, and `wardDescriptionReview: { "id": "wdr_01J9Z7A3B5C7D9E1F3G5H7J9KM", "status": "queued", "createdAt": "2026-11-18T09:20:00Z" }`. A member whose ward is already recorded keeps it: a later description queues exactly as a first one does, the answer returns their recorded `wardId` with `wardStatus:"resolved"`, and no submission moves, because sending a description for review is not a withdrawal of the ward on the record. A queued description never clears, replaces or re-opens a recorded ward.

The confirmation records the source of the candidate set it issued, in `EVT-007`'s `source`: `fallback` when the set came from the deterministic exact and alias path, and `model` when `C-080` produced it under `ward_candidate_suggestions`. The value is derived on the server from the set the member was shown and is never read from the request, so a caller cannot assert a provenance it was not given. The confirmed candidate's own match kind stays on `C-010`'s `source` field and is not re-recorded here.

## Failure codes

`VALIDATION_FAILED` with `fields:{"description":["REQUIRED","TOO_LONG"],"localGovernmentArea":"REQUIRED"}` when the local government area is required to disambiguate two wards with one name. `FORBIDDEN_ROLE` when `memberId` is not the session's member. `NOT_FOUND` when `confirmedWardId` does not exist. `SERVICE_DEGRADED` with `cause:"WARD_REFERENCE_UNAVAILABLE"`; the free-text description alone is then accepted and queued.
