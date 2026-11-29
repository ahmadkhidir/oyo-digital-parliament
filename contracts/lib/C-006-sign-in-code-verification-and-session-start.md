---
id: C-006
status: frozen
surface: server-action
entities: [Member]
---

# C-006: Sign-in code verification and session start

## Synopsis

**Auth:** Public

**Surface:** Server action `completeSignIn` on `/sign-in`

**Spec anchors:** FEAT-001, NFR-020, NFR-026, `screens/02-sign-in.md`

**Authority:** Verifies the code, resolves the account that holds the number, and opens a session.

## Request

```json
{
  "signInChallengeId": "sic_01J9Z6R4F7H2J9K1L3M5N7P0Q2",
  "code": "720418"
}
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
      "wardStatus": "resolved",
      "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
      "locale": "en-NG"
    },
    "session": { "established": true, "expiresAt": "2026-11-18T21:16:00Z" },
    "returnTo": "/s/ODP-004821"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:16:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `cause:"CODE_INCORRECT"`; `cause:"CODE_EXPIRED"`. `RATE_LIMITED` after three wrong attempts. `NOT_FOUND` when the challenge is unknown or has expired.
