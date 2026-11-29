---
id: C-048
status: frozen
surface: server-action
entities: [BudgetLineMatch, Commitment]
---

# C-048: Budget-line decision

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `decideBudgetLine` on `/admin/report-card`

**Spec anchors:** FEAT-009, EVT-029, EVT-030, `screens/20-report-card-workbench.md`

**Authority:** Confirms or rejects one candidate match. A confirmed match writes `budgetLineReference`, `budgetLineDescription`, `budgetLineAmount`, `budgetLineConfirmedById` and `budgetLineConfirmedAt` onto the Commitment; only a confirmed match may be published. Never confirms on behalf of a model.

## Request

```json
{ "budgetLineMatchId": "blm_01J9ZG6M8N1P3Q5R7S9T1UVWX", "status": "confirmed" }
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "budgetLineMatch": { "id": "blm_01J9ZG6M8N1P3Q5R7S9T1UVWX", "status": "confirmed", "confirmedById": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP" },
    "commitment": {
      "id": "com_01J9ZB2D4E6F8G1H3J5K7L9MNP",
      "budgetLineReference": "IB-N/WS/2027/014",
      "budgetLineDescription": "Rehabilitation of community boreholes, Ibadan North",
      "budgetLineAmount": 12000000,
      "budgetLineConfirmedById": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "budgetLineConfirmedAt": "2027-01-01T09:00:00Z"
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2027-01-01T09:00:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields:{"status":["REQUIRED","ENUM_MISMATCH"]}`. `CONFLICT_ALREADY_DECIDED` when the candidate was already confirmed or rejected by this or another staff member. `NOT_FOUND`. `FORBIDDEN_ROLE`.
