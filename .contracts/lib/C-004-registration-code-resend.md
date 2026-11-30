---
id: C-004
status: frozen
surface: server-action
entities: [PendingRegistration]
---

# C-004: Registration code resend

## Synopsis

**Auth:** Public

**Surface:** Server action `resendRegistrationCode` on `/join/confirm`

**Spec anchors:** FEAT-001, NFR-027, `screens/04-number-confirmation.md`

**Authority:** Issues one new code against the same PendingRegistration. Does not extend `expiresAt` beyond 24 hours from the original creation.

## Request

```json
{ "pendingRegistrationId": "prg_01J9Z6P2C4X8M1N7V5B3Q0R2T9" }
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "pendingRegistrationId": "prg_01J9Z6P2C4X8M1N7V5B3Q0R2T9",
    "codeSentAt": "2026-11-18T09:20:00Z",
    "expiresAt": "2026-11-19T09:14:00Z",
    "resendAvailableAt": "2026-11-18T09:21:00Z",
    "codeDelivery": { "status": "sent", "channel": "sms" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:20:00Z" }
}
```

## Failure codes

`NOT_FOUND` when the pending record has expired. `RATE_LIMITED` while the resend timer is cooling down or the number cap is reached. `SERVICE_DEGRADED` with `cause:"SMS_CHANNEL_UNAVAILABLE"` and `meta.pendingRegistrationPreserved:true`.
