---
id: C-082
status: frozen
surface: rpc
entities: [Commitment, BudgetLineMatch]
---

# C-082: `budget_line_extraction` capability

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `inference.invoke` with `capability:"budget_line_extraction"`

**Spec anchors:** FEAT-009, NFR-053, NFR-013, EVT-029, EVT-030, EVT-038, EVT-041, `screens/20-report-card-workbench.md`

**Authority:** Extracts candidate appropriation lines for a commitment. Returns candidates with a confidence score; nothing is published until a named staff member confirms it in `C-048`.

## Request

```json
{
  "capability": "budget_line_extraction",
  "modelVersion": "odp-budget-2026-08-1",
  "timeoutMs": 60000,
  "costCeilingMicrosPerThousand": 500000,
  "payload": {
    "commitmentText": "Rehabilitate the borehole at Agbowo market and keep it running.",
    "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
    "pillar": "infrastructure",
    "appropriationExcerpt": "…"
  }
}
```

## Response 200

```json
{
  "capability": "budget_line_extraction",
  "modelVersion": "odp-budget-2026-08-1",
  "outcome": "ok",
  "latencyMs": 8210,
  "costMicros": 430,
  "removedFields": ["owner", "memberId", "displayName"],
  "result": {
    "candidates": [
      { "lineReference": "IB-N/WS/2027/014", "lineDescription": "Rehabilitation of community boreholes, Ibadan North", "amount": 12000000, "confidence": 0.93 }
    ]
  }
}
```

## Failure codes

`CAPABILITY_UNAVAILABLE` with `result:null`; the workbench switches to manual reconciliation and every commitment shows as unmatched. `POLICY_VIOLATION` with `cause:"IDENTIFIER_PRESENT"`; an owner name in the payload is refused rather than silently used. `VALIDATION_FAILED` when `commitmentText` or `appropriationExcerpt` is missing. `RATE_LIMITED`.
