---
id: C-080
status: frozen
surface: rpc
entities: [Ward]
---

# C-080: `ward_candidate` capability

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `inference.invoke` with `capability:"ward_candidate"`

**Spec anchors:** FEAT-002, NFR-051, NFR-014, EVT-006, EVT-038, EVT-039, EVT-041, `screens/05-ward-confirmation.md`

**Authority:** Returns up to three candidate wards with a confidence ordering. Never assigns a ward; an unconfirmed candidate changes nothing.

## Request

```json
{
  "capability": "ward_candidate",
  "modelVersion": "odp-ward-2026-08-1",
  "timeoutMs": 1500,
  "costCeilingMicrosPerThousand": 50000,
  "payload": {
    "description": "Behind Agbowo market, near the express",
    "localGovernmentArea": "Ibadan North",
    "candidateLimit": 3
  }
}
```

## Response 200

```json
{
  "capability": "ward_candidate",
  "modelVersion": "odp-ward-2026-08-1",
  "outcome": "ok",
  "latencyMs": 268,
  "costMicros": 21,
  "removedFields": ["memberId", "fullName", "telephoneNumber"],
  "result": {
    "candidates": [
      { "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM", "confidence": 0.88, "rank": 1 },
      { "wardId": "wrd_01J9Z5B2C3D4E5F6G7H8J9KMP", "confidence": 0.42, "rank": 2 }
    ]
  }
}
```

## Failure codes

`CAPABILITY_UNAVAILABLE` with `result:null`; the caller falls back to alias and exact matching and then to the review queue. `POLICY_VIOLATION` with `cause:"IDENTIFIER_PRESENT"`; a description containing a telephone-number pattern is refused. `VALIDATION_FAILED` when `description` is missing or exceeds 500 characters. `RATE_LIMITED`.
