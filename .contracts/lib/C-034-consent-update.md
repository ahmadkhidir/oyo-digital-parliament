---
id: C-034
status: frozen
surface: server-action
entities: [Consent, Member]
---

# C-034: Consent update

## Synopsis

**Auth:** Member session

**Surface:** Server action `updateConsent` on `/me`

**Spec anchors:** FEAT-012, EVT-046, `screens/13-my-record.md`

**Authority:** Grants or withdraws exactly one optional purpose. Takes effect immediately. Consent is never bundled into registration and never inferred.

## Request

```json
{ "purpose": "record_transfer", "granted": false }
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "consent": {
      "id": "cns_01J9ZE3H5J7K9L1M3N5P7Q9RST",
      "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "purpose": "record_transfer",
      "granted": false,
      "recordedAt": "2026-10-02T09:00:00Z",
      "withdrawnAt": "2026-11-21T07:10:00Z"
    },
    "effectiveImmediately": true
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-21T07:10:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields:{"purpose":["REQUIRED","ENUM_MISMATCH"],"granted":["REQUIRED","ENUM_MISMATCH"]}`. `CONFLICT_ALREADY_DECIDED` with `cause:"CONSENT_ALREADY_IN_STATE"`. `SERVICE_DEGRADED`.
