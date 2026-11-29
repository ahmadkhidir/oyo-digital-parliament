---
id: C-071
status: frozen
surface: rpc
entities: [Ward, WardDescriptionReview]
---

# C-071: Ward reference boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `ward.*`

**Spec anchors:** FEAT-002, `architecture.md` Ward Reference Service

**Authority:** Resolves descriptions to wards, serves the ward reference, and records confirmations and alias accumulation. Never assigns a ward to a member or a submission on its own; the caller applies the resolution.

## Request

```json
{
  "operation": "getWard | listByLocalGovernmentArea | matchDescription | appendAlias | recordResolution",
  "args": {
    "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
    "description": "Behind Agbowo market, near the express",
    "localGovernmentArea": "Ibadan North",
    "reviewId": "wdr_01J9Z7A3B5C7D9E1F3G5H7J9KM",
    "limit": 3
  }
}
```

## Response 200

```json
{
  "operation": "matchDescription",
  "result": {
    "candidates": [
      { "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM", "name": "Ward IV, Agbowo", "localGovernmentArea": "Ibadan North", "matchType": "alias", "rank": 1 }
    ],
    "capabilityStatus": "on"
  }
}
```

`matchType` is exactly one of `model`, `exact` or `alias`, the three values `C-010` prints as a candidate's `source`: `model` when the capability ranked the candidate, `exact` when the description equals the ward's name, and `alias` when it equals a recorded alias. A caller that renders the boundary's answer prints the value unchanged.

## Failure codes

`NOT_FOUND` for an unknown ward or review. `VALIDATION_FAILED` for an unknown operation, a description over 500 characters, or a missing local government area where two wards share a name. `POLICY_VIOLATION` when appending an alias to a `seeded` ward without a confirmed description. `SERVICE_DEGRADED` with `cause:"WARD_REFERENCE_UNAVAILABLE"`; the caller falls back to the free-text path.
