---
id: C-003
status: frozen
surface: server-action
entities: [Member, PendingRegistration]
---

# C-003: Registration code verification and account creation

## Synopsis

**Auth:** Public

**Surface:** Server action `confirmRegistration` on `/join/confirm`

**Spec anchors:** FEAT-001, NFR-020, EVT-003, EVT-004, `screens/04-number-confirmation.md`

**Authority:** Accepts a one-time code, marks the PendingRegistration verified and creates the Member in `registered`. Establishes the session. Does not assign a ward. Creates no account when the number has come to belong to an account since the pending registration was made.

## Request

```json
{ "pendingRegistrationId": "prg_01J9Z6P2C4X8M1N7V5B3Q0R2T9", "code": "418302" }
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "member": {
      "id": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "displayName": "Seun A.",
      "identityState": "registered",
      "verificationMethod": "self_code",
      "wardStatus": "unresolved",
      "locale": "en-NG",
      "createdAt": "2026-11-18T09:16:00Z"
    },
    "session": { "established": true, "expiresAt": "2026-11-18T21:16:00Z" },
    "nextScreen": "/join/ward"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:16:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields:{"code":["REQUIRED","PATTERN_MISMATCH"]}`; a well-formed code that does not match answers `cause:"CODE_INCORRECT"` with `attemptsRemaining` on the failure envelope — `2` after the first wrong code and `1` after the second — and `cause:"CODE_EXPIRED"` where the code window has closed. `NOT_FOUND` when the PendingRegistration is unknown or already expired (`cause:"PENDING_REGISTRATION_EXPIRED"`). `CONFLICT_ALREADY_DECIDED` with `cause:"CODE_ALREADY_USED"` when the same code would create a second account, and with `cause:"NUMBER_ALREADY_REGISTERED"` and `meta.recoveryPath:"/sign-in"` when the number has come to belong to an account since the pending registration was made, in which case no account and no session are created. `RATE_LIMITED` after three wrong attempts, with `attemptsRemaining:0`, a short cooldown in `retryAfterSeconds`, and `meta.recoveryPath:"/join/confirm"` so the screen offers a resend.
