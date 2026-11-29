---
id: C-046
status: frozen
surface: server-action
entities: [DeliveryEvidence, Commitment]
---

# C-046: Delivery evidence record

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `recordDeliveryEvidence` on `/admin/report-card`

**Spec anchors:** FEAT-009, `screens/20-report-card-workbench.md`, `screens/11-quarterly-report-card.md`

**Authority:** Records DeliveryEvidence against a commitment and states whether it may be published. Private evidence supports a delivered status without appearing on the public record.

## Request

```json
{
  "commitmentId": "com_01J9ZB2D4E6F8G1H3J5K7L9MNP",
  "type": "site_visit",
  "reference": "Visit 2027-02-14, Agbowo market",
  "description": "The borehole was running and the ward officer confirmed the pump installation.",
  "public": true
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "deliveryEvidence": {
      "id": "dev_01J9ZG5L7M9N1P3Q5R7S9T1UVW",
      "commitmentId": "com_01J9ZB2D4E6F8G1H3J5K7L9MNP",
      "type": "site_visit",
      "reference": "Visit 2027-02-14, Agbowo market",
      "description": "The borehole was running and the ward officer confirmed the pump installation.",
      "recordedById": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "recordedAt": "2027-02-15T09:00:00Z",
      "public": true
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2027-02-15T09:00:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields` for `type` (`REQUIRED`, `ENUM_MISMATCH`), `reference` (`REQUIRED`, `TOO_LONG` at 200), `description` (`REQUIRED`, `TOO_LONG` at 1000), `public` (`REQUIRED`). `NOT_FOUND`. `FORBIDDEN_ROLE`.
