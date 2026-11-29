---
id: C-002
status: frozen
surface: server-action
entities: [Member, PendingRegistration]
---

# C-002: Registration submission and code dispatch

## Synopsis

**Auth:** Public

**Surface:** Server action `registerResident` on `/join`; transport `POST /api/join/registrations`

**Spec anchors:** FEAT-001, NFR-004, NFR-020, NFR-027, EVT-042, `screens/03-registration-form.md`, `screens/04-number-confirmation.md`

**Authority:** Creates a PendingRegistration and requests a code. Creates no Member, no session and no public record. A telephone number belongs to at most one account, so a number that already belongs to one is refused rather than accepted a second time.

## Request

```json
{
  "fullName": "Oluwaseun Adeyemi",
  "declaredAge": 24,
  "telephoneNumber": "+2348031234567",
  "displayName": "Seun A.",
  "locale": "en-NG"
}
```

`displayName` may be omitted; the server then generates one from the first name and a number.

## Response 201

```json
{
  "ok": true,
  "data": {
    "pendingRegistrationId": "prg_01J9Z6P2C4X8M1N7V5B3Q0R2T9",
    "telephoneNumber": "+2348031234567",
    "expiresAt": "2026-11-19T09:14:00Z",
    "codeSentAt": "2026-11-18T09:14:00Z",
    "codeDelivery": { "status": "sent", "channel": "sms", "resendAvailableAt": "2026-11-18T09:15:00Z" },
    "nextScreen": "/join/confirm"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:14:00Z" }
}
```

When the SMS gateway is unavailable the response is still `201`, with `codeDelivery.status` set to `"delayed"` and `resendAvailableAt` present; the PendingRegistration is held for 24 hours and no account exists.

## Failure codes

`VALIDATION_FAILED` with `fields` covering `fullName` (`REQUIRED`, `TOO_LONG`), `declaredAge` (`REQUIRED`, `OUT_OF_BAND` for outside 18–35), `telephoneNumber` (`REQUIRED`, `PATTERN_MISMATCH` against `^\+234[0-9]{10}$`), `displayName` (`TOO_LONG`), `locale` (`ENUM_MISMATCH`), and `cause:"ALREADY_REGISTERED"` with `fields:{"telephoneNumber":"ALREADY_SET"}` and `meta.recoveryPath:"/sign-in"` when the number belongs to an account. `RATE_LIMITED` per number and per IP. `SERVICE_DEGRADED` only when both the store and the SMS gateway refuse, in which case nothing is created.
