---
id: C-092
status: frozen
surface: server-action
entities: [StaffUser, StaffCredential, AuditEvent]
---

# C-092: Staff authentication and staff session

## Synopsis

**Auth:** Public for the sign-in challenge; staff session for every other operation

**Surface:** Server actions `beginStaffSignIn` on `/staff/sign-in`, `verifyStaffSecondFactor` on `/staff/2fa`, `enrolStaffSecondFactor` on `/staff/2fa` and `signOutStaff` in the admin shell; route handler `GET /api/staff/session`. The entry groups the five operations of one sign-in flow, and each states its own surface and auth below; no operation inherits another's auth. The staff cookie `odp_staff_session` lives in a namespace separate from the member `odp_session` and is set `HttpOnly`, `SameSite=Lax` and `Secure`; neither cookie authenticates the other's surface.

**Spec anchors:** NFR-020, NFR-021, NFR-026, NFR-028, `architecture.md` Cross-Cutting Concerns, `operations.md` Admin & Governance, `schema.md` StaffUser and StaffCredential

**Authority:** Opens one staff session from a username and a password, satisfies it with a time-based one-time password or an unused recovery code, enrols the second factor once, reports the session and ends it. It reads no member record and carries no member identifier, name, telephone number or ward description. It never creates or changes a StaffUser's role, external flag, authorised wards or active state. While the second factor is unsatisfied the session reaches the enrolment screen and the session read and nothing else. Every state change appends its AuditEvent (`C-090`) before it answers, with a stable reason token and never the password, a code, a recovery code or the TOTP secret.

## Request (sign-in challenge, public)

```json
{ "username": "a.balogun", "password": "market-lantern-river-2026" }
```

`username` matches `^[a-z0-9][a-z0-9._-]{2,31}$`; it is a staff identifier and never a member identifier, a telephone number or an email address. `password` is 12 to 128 characters, compared against the stored Argon2id hash at cost 12 or above (`NFR-021`), and is never logged, echoed or returned.

## Response 200 (challenge opened)

```json
{
  "ok": true,
  "data": {
    "session": { "established": true, "secondFactorSatisfied": false, "expiresAt": "2026-11-18T09:24:00Z", "absoluteExpiresAt": "2026-11-18T09:24:00Z" },
    "secondFactorEnrolled": true,
    "nextScreen": "/staff/2fa"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:14:00Z" }
}
```

The password step opens the session without satisfying the second factor. The challenge lasts ten minutes, idle and absolute at once, and admits the verification, the enrolment, the session read and the sign-out only. When `secondFactorEnrolled` is `false` the answer carries `nextScreen:"/staff/2fa"` and enrolment is the only screen the session may reach. A `200` here is not a sign-in: no `C-040` to `C-069` operation is admitted until a verification satisfies the factor.

## Request (second factor, staff session)

```json
{ "code": "492013", "recoveryCode": null }
```

Exactly one of `code` and `recoveryCode` is present. `code` is the six-digit code for the current thirty-second step, verified with a one-step tolerance either side; `recoveryCode` spends one unused recovery code. Either is single-use.

## Response 200 (second factor satisfied)

```json
{
  "ok": true,
  "data": {
    "staff": {
      "id": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "fullName": "A. Balogun",
      "role": "response_staff",
      "external": false,
      "authorisedWardIds": [],
      "secondFactorSatisfied": true,
      "secondFactorEnrolled": true
    },
    "session": { "expiresAt": "2026-11-18T09:44:00Z", "absoluteExpiresAt": "2026-11-18T17:14:00Z" },
    "nextScreen": "/admin"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:14:00Z" }
}
```

Verification replaces the challenge with the staff session: the idle timeout is thirty minutes, renewed by each request the session authorises, and the absolute timeout is eight hours from the password step and is never extended. A recovery code consumed here is marked spent and recorded as `staff.recovery_code_used`. Only a session with `secondFactorSatisfied:true` may call `C-040` to `C-069`; from an unsatisfied session each of those operations answers `UNAUTHENTICATED` with `cause:"SECOND_FACTOR_REQUIRED"` and `meta.recoveryPath` naming the verification screen.

## Request (enrolment begin, staff session)

```json
{ "action": "begin" }
```

## Response 200 (enrolment begun)

```json
{
  "ok": true,
  "data": {
    "totp": {
      "otpauthUri": "otpauth://totp/Oyo%20Digital%20Parliament:a.balogun?secret=JBSWY3DPEHPK3PXP&issuer=Oyo%20Digital%20Parliament&algorithm=SHA1&digits=6&period=30",
      "secret": "JBSWY3DPEHPK3PXP",
      "algorithm": "SHA1",
      "digits": 6,
      "periodSeconds": 30
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:16:00Z" }
}
```

The secret is returned on this answer only. It is never returned again and never enters a log, an audit reason, an analytics event or a cache key; the stored copy is encrypted at rest.

## Request (enrolment confirm, staff session)

```json
{ "action": "confirm", "code": "492013" }
```

## Response 200 (enrolment complete)

```json
{
  "ok": true,
  "data": {
    "secondFactorEnrolled": true,
    "secondFactorEnrolledAt": "2026-11-18T09:20:00Z",
    "recoveryCodes": [
      "5F2C-9A71-KM04-QD7V",
      "8H3N-2B60-RT51-WCYZ",
      "2P7M-XR48-JN93-FB6T",
      "9K4W-7D2Q-VB18-HL5S",
      "6T8X-M3CN-40PZ-KR7W",
      "QD2V-5H9B-XN61-TM4K",
      "3WZC-K7P5-2M8N-9RXQ",
      "V6N9-4KT2-8C7P-ZM3H",
      "7H4M-QV9X-5B2K-ND8T",
      "M8X3-6RZV-9K4P-TC5N"
    ],
    "nextScreen": "/admin"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:20:00Z" }
}
```

Confirmation verifies one code against the secret issued at `begin`, writes `secondFactorEnrolledAt` and the recovery-code hashes on the `StaffCredential` record whose identifier carries the `scd_` prefix (`C-001`), sets `StaffUser.secondFactorEnrolled` and answers with the ten recovery codes. The codes are shown once in this answer, held only as hashes, and are single-use. This is the only write this entry makes to a StaffUser, and `C-068` never sets the flag. `C-093` clears it when an operator resets a credential, after which the staff member enrols again through this entry before reaching any admin screen.

## Enrolment replay

The recovery codes are the one answer in this document that a replay never repeats. Confirmation records no code list in the idempotency store, so a repeat — the same `Idempotency-Key` resubmitted or the confirm screen sent again under a new key — answers `POLICY_VIOLATION` with `cause:"SECOND_FACTOR_ALREADY_ENROLLED"` and `meta.recoveryPath:"/admin"`. It never displays the codes a second time and never performs a second enrolment. This is the exception to the replay rule below, because storing the answer would keep a second plaintext copy of secrets the credential holds only as hashes.

## Request (session read)

```json
{ "query": {} }
```

## Response 200 (signed out)

```json
{
  "data": { "signedIn": false, "staff": null, "session": null, "nextScreen": "/staff/sign-in" },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:24:30Z", "degraded": false }
}
```

## Response 200 (challenge session, enrolment pending)

```json
{
  "data": {
    "signedIn": true,
    "staff": {
      "id": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "fullName": "A. Balogun",
      "role": "response_staff",
      "external": false,
      "authorisedWardIds": [],
      "secondFactorSatisfied": false,
      "secondFactorEnrolled": false
    },
    "session": { "expiresAt": "2026-11-18T09:26:00Z", "absoluteExpiresAt": "2026-11-18T09:26:00Z" },
    "nextScreen": "/staff/2fa"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:16:30Z", "degraded": false }
}
```

The satisfied session answers the same shape with `secondFactorSatisfied:true`, `secondFactorEnrolled:true` and `nextScreen:"/admin"`; a session awaiting its factor names `/staff/2fa`. The `staff` object is the `C-007` staff projection with `secondFactorEnrolled` added, and the two entries read one session, so the role, the external flag and the authorised wards cannot disagree between them. The read admits a caller with no session and answers `signedIn:false`, because a signed-out admin caller is a state the shell must render rather than an error; it never returns a member object.

## Request (sign-out, staff session)

```json
{ "scope": "current" }
```

## Response 204

no body; the cookie is cleared with `Max-Age=0`. Sign-out ends the current staff session only. A role change, a deactivation, a credential reset by the operator (`C-093`) and the absolute timeout each end every session for that staff user, and the session read then answers signed out.

## Lockout and attempt accounting

- Five failed authentications within fifteen minutes — a wrong password, a wrong code, an unknown recovery code or a spent recovery code — lock the credential for thirty minutes. The count clears on a successful verification and when a lock lapses.
- A locked credential refuses the password step and the second-factor step alike with `RATE_LIMITED`, `cause:"ACCOUNT_LOCKED"` and `retryAfterSeconds` equal to the time left on the lock.
- An unknown username and a wrong password produce one answer, `UNAUTHENTICATED` with `cause:"STAFF_CREDENTIALS_INVALID"`, and the same work is done either way, so no answer reveals whether a username exists.
- A failure is recorded as `staff.sign_in_refused` with a stable reason token (`CREDENTIALS_INVALID`, `SECOND_FACTOR_INCORRECT`, `RECOVERY_CODE_UNKNOWN`, `RECOVERY_CODE_SPENT`, `ACCOUNT_LOCKED`, `STAFF_INACTIVE`); an accepted password step is `staff.sign_in_started`, a satisfied factor is `staff.signed_in`, and a sign-out is `staff.signed_out`.
- Every operation except the session read carries the `C-001` `Idempotency-Key`. A replay returns the recorded answer rather than opening a second session, spending a second recovery code or appending a second audit event. Enrolment confirmation is the stated exception: a repeat answers the already-enrolled failure, never the recorded answer, because that answer carries the recovery codes.
- Authentication is rate-limited per account and per source address. The five-attempt lockout is the cap the specification fixes; the remaining caps are operator configuration (`NFR-027`).
- This entry emits no analytics event. A staff username is a staff identifier and never enters analytics; the events in `analytics.md` are product events about residents.

## Failure codes

`VALIDATION_FAILED` with `fields` for `username` (`REQUIRED`, `PATTERN_MISMATCH`), `password` (`REQUIRED`, `TOO_SHORT` below 12, `TOO_LONG` above 128), `code` (`REQUIRED`, `PATTERN_MISMATCH` outside six digits), `recoveryCode` (`REQUIRED`, `PATTERN_MISMATCH`; `ALREADY_SET` when a code and a recovery code are both supplied), `action` (`REQUIRED`, `ENUM_MISMATCH`), `scope` (`ENUM_MISMATCH`), and a missing `Idempotency-Key` as `C-001` states. `UNAUTHENTICATED` for a wrong username or password (`cause:"STAFF_CREDENTIALS_INVALID"`), no session or a session past its idle or absolute timeout (`cause:"STAFF_SESSION_REQUIRED"`), a challenge past its ten minutes (`cause:"SECOND_FACTOR_CHALLENGE_EXPIRED"`), a wrong code (`cause:"SECOND_FACTOR_INCORRECT"`), and an unknown or spent recovery code (`cause:"RECOVERY_CODE_UNKNOWN"`, `cause:"RECOVERY_CODE_SPENT"`). `FORBIDDEN_ROLE` with `cause:"STAFF_INACTIVE"` for a credential whose account is not active, and with `cause:"MEMBER_SESSION_PRESENT"` when a `C-008` member session calls a staff operation. `POLICY_VIOLATION` with `cause:"SECOND_FACTOR_NOT_ENROLLED"` and `meta.recoveryPath:"/staff/2fa"` when verification is attempted before enrolment, and with `cause:"SECOND_FACTOR_ALREADY_ENROLLED"` when enrolment is begun or confirmed on an enrolled credential, which is also the answer to a repeated confirmation and carries `meta.recoveryPath:"/admin"`. `RATE_LIMITED` with `cause:"ACCOUNT_LOCKED"` and `retryAfterSeconds`, and for the per-address cap. `SERVICE_DEGRADED` with `cause:"SESSION_STORE_UNAVAILABLE"` when the session cannot be read or written, and with `cause:"CREDENTIAL_STORE_UNAVAILABLE"` when the credential cannot be read; either refusal admits nobody and leaves an existing session untouched. No operation in this entry answers `NOT_FOUND`, because an unknown username, an unknown recovery code and a wrong one are deliberately indistinguishable.
