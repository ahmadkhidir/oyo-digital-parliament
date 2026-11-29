---
id: C-005
status: frozen
surface: server-action
entities: [Member]
---

# C-005: Sign-in code request

## Synopsis

**Auth:** Public

**Surface:** Server action `requestSignInCode` on `/sign-in`

**Spec anchors:** FEAT-001, NFR-020, NFR-027, EVT-002, `screens/02-sign-in.md`

**Authority:** Starts a sign-in challenge for a number that belongs to a Member. Answers with the challenge and the delivery state, and reveals no account name and no account list, because a number belongs to at most one account.

## Request

```json
{ "telephoneNumber": "+2348031234567" }
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "signInChallengeId": "sic_01J9Z6R4F7H2J9K1L3M5N7P0Q2",
    "codeDelivery": { "status": "sent", "channel": "sms", "resendAvailableAt": "2026-11-18T09:15:00Z" },
    "expiresAt": "2026-11-18T09:24:00Z"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:14:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields:{"telephoneNumber":["REQUIRED","PATTERN_MISMATCH"]}`. `NOT_FOUND` with `cause:"NO_ACCOUNT_FOR_NUMBER"` and `meta.recoveryPath:"/join"`. `RATE_LIMITED` with `retryAfterSeconds`. `SERVICE_DEGRADED` with `cause:"SMS_CHANNEL_UNAVAILABLE"`.
