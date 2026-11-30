---
id: C-070
status: frozen
surface: rpc
entities: [Member, StaffUser, Consent]
---

# C-070: Identity and access boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `identity.*`

**Spec anchors:** FEAT-001, FEAT-012, NFR-028, NFR-040, `architecture.md` Identity and Access Service

**Authority:** The only component permitted to read a member's `fullName`, `telephoneNumber` or `declaredAge`, apart from the member's own `C-032` view. Every other component receives a member identifier and a display name only. Every call that touches personal data is logged, including refusals.

## Request

```json
{
  "operation": "resolveActor | getMemberIdentity | assertPersonalDataPermission | createAttestedAccount | anonymiseMember | exportMemberData | listRolesForStaff",
  "caller": { "component": "submission_service", "correlationId": "req_01J9Z6M2V4" },
  "args": {
    "sessionToken": "opaque",
    "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
    "purpose": "attribution | member_data_request | residence_review | assisted_intake"
  }
}
```

## Response 200

```json
{
  "operation": "resolveActor",
  "result": {
    "actorType": "member",
    "actorId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
    "role": "member",
    "identityState": "checked",
    "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
    "wardStatus": "resolved",
    "locale": "en-NG",
    "sessionExpiresAt": "2026-11-18T21:16:00Z"
  },
  "personalDataReturned": false
}
```

`getMemberIdentity` returns `fullName`, `telephoneNumber` and `declaredAge` only when `purpose` is one of the four permitted purposes and the caller holds the permission; otherwise it returns the identifier and display name with `personalDataReturned:false`.

## Failure codes

`FORBIDDEN_ROLE` with `cause:"PERSONAL_DATA_PERMISSION_ABSENT"`; the attempt is logged as `member_data.read_refused`. `NOT_FOUND` when the member is unknown or anonymised. `LEGAL_HOLD` when an anonymisation is blocked by an open LegalReview, with the review date. `VALIDATION_FAILED` for an unknown `operation` or a missing `purpose`. `SERVICE_DEGRADED` when the store is unreachable; no cached personal data is ever served.
