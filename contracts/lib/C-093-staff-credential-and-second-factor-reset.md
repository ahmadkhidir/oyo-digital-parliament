---
id: C-093
status: frozen
surface: server-action
entities: [StaffUser, StaffCredential]
---

# C-093: Staff credential and second-factor reset

## Synopsis

**Auth:** Staff session (operator, second factor satisfied)

**Surface:** Server action `resetStaffCredential` on `/admin`

**Spec anchors:** NFR-020, NFR-021, NFR-026, NFR-028, `operations.md` Admin & Governance, `schema.md` StaffUser and StaffCredential

**Authority:** Resets one other staff user's credential: replaces the password, clears the enrolled second factor and its recovery codes, clears the lockout, and ends that user's sessions so they must enrol again before returning to work. It changes no role, no external flag, no authorised ward and no active state, and it reactivates nobody. It reads no member record and returns no part of the credential: not the password it accepted, not the TOTP secret, not a recovery code. It appends one AuditEvent (`C-090`) before it answers, carrying the operator as actor, the target staff user as the entity, the time and the operator's reason. A refused reset appends `staff.credential_reset_refused` with its refusal cause as the reason, so no attempt is silently dropped.

## Request

```json
{
  "staffUserId": "stf_01J9ZL1M3N5P7Q9R1S3T5V7WXY",
  "newPassword": "harbour-lantern-quiet-2026",
  "reason": "Second-factor handset lost; identity confirmed in person against the staff record."
}
```

`staffUserId` names the staff user being reset. `newPassword` is 12 to 128 characters and is hashed with Argon2id at cost 12 or above before it is stored; the operator hands it over in person and it is never echoed. `reason` is required, at most 500 characters, and is the audit reason: it must not reproduce the password, a code, the TOTP secret or member data.

## Response 200

```json
{
  "ok": true,
  "data": {
    "staffUser": {
      "id": "stf_01J9ZL1M3N5P7Q9R1S3T5V7WXY",
      "fullName": "B. Adebayo",
      "role": "external_reviewer",
      "external": true,
      "secondFactorEnrolled": false,
      "active": true
    },
    "credential": {
      "passwordChangedAt": "2026-11-18T10:00:00Z",
      "secondFactorEnrolledAt": null,
      "failedAttemptCount": 0,
      "lockedUntil": null
    },
    "sessionsEnded": 2,
    "nextStep": "re_enrol"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T10:00:00Z" }
}
```

The write replaces `passwordHash` and sets `passwordChangedAt`, clears `totpSecretEncrypted`, `secondFactorEnrolledAt`, `recoveryCodes`, `failedAttemptCount` and `lockedUntil`, and sets `StaffUser.secondFactorEnrolled` to false. The target's live sessions end: `sessionsEnded` reports how many, a session presented afterwards is refused, and the target reaches no `C-040` to `C-069` admin surface until a fresh `C-092` enrolment and verification succeed. Recovery codes are issued to the staff member on their own enrolment screen and never to the operator. An inactive account can be reset and stays inactive; reactivating it is `C-068`'s write.

## Self-reset

a reset may not target the caller's own account. The request is refused with `POLICY_VIOLATION` and `cause:"SELF_RESET_REQUIRES_SECOND_OPERATOR"`, and the second operator signs in and performs the reset; there is no self-service recovery path, which is the accepted cost recorded in ADR-004. Resetting the last other operator's credential is permitted, because the caller remains an active operator.

## Idempotency

a replay carrying the same `Idempotency-Key` answers the recorded result without a second write, a second session-ending sweep or a second audit event. A repeat under a new key against a credential already in this state applies the same end state, reports `sessionsEnded:0` because there is nothing left to end, and appends its own `staff.credential_reset` event; it is neither refused nor doubled.

## Failure codes

`VALIDATION_FAILED` with `fields` for `staffUserId` (`REQUIRED`, `PATTERN_MISMATCH`), `newPassword` (`REQUIRED`, `TOO_SHORT` below 12, `TOO_LONG` above 128, `ALREADY_SET` when it matches the password being replaced), `reason` (`REQUIRED`, `TOO_LONG` above 500), and a missing `Idempotency-Key` as `C-001` states. `UNAUTHENTICATED` with `cause:"STAFF_SESSION_REQUIRED"` when there is no session or it has expired, and with `cause:"SECOND_FACTOR_REQUIRED"` when the operator's session has not satisfied its factor. `FORBIDDEN_ROLE` with `cause:"OPERATOR_REQUIRED"` for any other staff role, and with `cause:"MEMBER_SESSION_PRESENT"` when a `C-008` member session calls it. `POLICY_VIOLATION` with `cause:"SELF_RESET_REQUIRES_SECOND_OPERATOR"` for a self-targeted reset. `NOT_FOUND` when the staff user or their credential does not exist. `RATE_LIMITED` per operator account with `retryAfterSeconds`; the cap is operator configuration (`NFR-027`). `SERVICE_DEGRADED` with `cause:"CREDENTIAL_STORE_UNAVAILABLE"`; a failed write or a failed audit append leaves the credential, the lock and the sessions exactly as they were.
