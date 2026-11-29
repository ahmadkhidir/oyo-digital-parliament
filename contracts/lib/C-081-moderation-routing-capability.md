---
id: C-081
status: frozen
surface: rpc
entities: [Comment]
---

# C-081: `moderation_routing` capability

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `inference.invoke` with `capability:"moderation_routing"`

**Spec anchors:** FEAT-011, NFR-052, NFR-015, EVT-020, EVT-022, EVT-038, EVT-041, `screens/17-moderation-log.md`

**Authority:** Returns exactly one advisory label from `ordinary`, `abuse_or_threat`, `named_allegation`, `spam`. The label orders the moderator's queue. It never removes, holds, publishes or changes a comment's status, and criticism of the candidate is never a label it may produce.

## Request

```json
{
  "capability": "moderation_routing",
  "modelVersion": "odp-mod-2026-08-1",
  "timeoutMs": 30000,
  "costCeilingMicrosPerThousand": 100000,
  "payload": {
    "commentBody": "The tender was never advertised in this ward, so how did the contractor get chosen?"
  }
}
```

## Response 200

```json
{
  "capability": "moderation_routing",
  "modelVersion": "odp-mod-2026-08-1",
  "outcome": "ok",
  "latencyMs": 1904,
  "costMicros": 74,
  "removedFields": ["memberId", "displayName"],
  "result": { "routingFlag": "ordinary", "confidence": 0.93 }
}
```

A response whose `routingFlag` is anything other than the four enum values is discarded and reported as `outcome:"error"`.

## Failure codes

`CAPABILITY_UNAVAILABLE` with `result:null`; the queue falls back to chronological order with no flag. `POLICY_VIOLATION` with `cause:"IDENTIFIER_PRESENT"`. `VALIDATION_FAILED` when `commentBody` is missing or empty. `RATE_LIMITED`.
