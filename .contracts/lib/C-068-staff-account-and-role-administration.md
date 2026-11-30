---
id: C-068
status: frozen
surface: server-action
entities: [StaffUser, StaffCredential]
---

# C-068: Staff account and role administration

## Synopsis

**Auth:** Staff session (operator)

**Surface:** Server action `administerStaffUser` on `/admin`

**Spec anchors:** FEAT-011, FEAT-012, NFR-020, `operations.md` Admin & Governance, `release.md` Change approval

**Authority:** Creates a StaffUser or changes `role`, `authorisedWardIds` and `active`. Every staff role requires a second factor, and an account created here cannot work an admin queue until the staff member has enrolled through `C-092` and verified the factor. An `external_reviewer` must have `external:true`. No account may both read member personal data and see field operations. A change to a verification or identity rule requires the campaign director.

## Request

```json
{
  "staffUserId": null,
  "fullName": "B. Adebayo",
  "role": "external_reviewer",
  "external": true,
  "authorisedWardIds": [],
  "active": true
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "staffUser": {
      "id": "stf_01J9ZL1M3N5P7Q9R1S3T5V7WXY",
      "fullName": "B. Adebayo",
      "role": "external_reviewer",
      "external": true,
      "authorisedWardIds": [],
      "secondFactorEnrolled": false,
      "active": true,
      "createdAt": "2026-11-22T11:00:00Z"
    },
    "permissionsGranted": ["moderation.review", "appeal.decide", "audit.access_log.read"]
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-22T11:00:00Z" }
}
```

`secondFactorEnrolled` is read, never written: a new account is created unenrolled with no credential enrolled, and the flag becomes true only when the staff member confirms enrolment under `C-092`. The response reports it so the operator can tell which accounts have not yet enrolled.

## Failure codes

`VALIDATION_FAILED` with `fields` for `fullName` (`REQUIRED`, `TOO_LONG`), `role` (`REQUIRED`, `ENUM_MISMATCH` against the six staff roles), `external` (`REQUIRED`, `IMMUTABLE` when a role change would strip external status from an `external_reviewer`), and `authorisedWardIds` (`REQUIRED` for `ward_organiser`). `POLICY_VIOLATION` with `cause:"COMBINED_ACCESS_FORBIDDEN"` when the requested role would hold both member-data access and field operations. `FORBIDDEN_ROLE`. `CONFLICT_ALREADY_DECIDED` when deactivating the last active operator.
