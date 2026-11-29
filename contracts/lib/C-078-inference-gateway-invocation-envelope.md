---
id: C-078
status: frozen
surface: rpc
entities: []
---

# C-078: Inference Gateway invocation envelope

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `inference.invoke`

**Spec anchors:** NFR-012, NFR-013, NFR-014, NFR-015, NFR-045, NFR-050, NFR-051, NFR-052, NFR-053, `architecture.md` Inference Gateway

**Authority:** The only component permitted to call a model provider. Strips identifiers before anything leaves the platform, enforces the pinned version, timeout and cost ceiling per capability, and returns nothing on timeout or refusal so the caller falls back. No call originates from a page read. It cannot publish, decide, hold or remove anything.

## Request

```json
{
  "capability": "similar_submission | ward_candidate | moderation_routing | budget_line_extraction",
  "modelVersion": "odp-sim-2026-08-1",
  "timeoutMs": 1500,
  "costCeilingMicrosPerThousand": 50000,
  "caller": { "component": "submission_service", "correlationId": "req_01J9Z6M2V4" },
  "payload": {}
}
```

The gateway rewrites `modelVersion`, `timeoutMs` and `costCeilingMicrosPerThousand` from its pinned configuration; a caller-supplied value that differs is ignored and recorded. Every payload is checked against the de-identification rule before dispatch: `fullName`, `telephoneNumber`, `displayName`, `memberId`, `authorId`, `moderatorId`, `reviewerId`, `requestedById`, `confirmedById` and any free-text field carrying an address are removed or replaced with a neutral token. A payload containing a telephone-number pattern is refused.

## De-identification rule

the outbound payload contains no name, no telephone number, no member identifier, and no ward description beyond the `wardId` needed to scope a ranking. Preferred removal is omission; where a field is structurally required, the gateway substitutes a constant. The gateway reports `removedFields` on every response so payload inspection required by `NFR-045` is reproducible.

## Response 200

```json
{
  "capability": "similar_submission",
  "modelVersion": "odp-sim-2026-08-1",
  "outcome": "ok",
  "latencyMs": 412,
  "costMicros": 38,
  "removedFields": ["memberId", "displayName"],
  "result": {}
}
```

`outcome` is `ok`, `timeout`, `refused`, `disabled` or `error`. `result` carries the shape defined in `C-079` to `C-082`, and is `null` on every outcome other than `ok`. There is no partial result.

## Failure codes

`CAPABILITY_UNAVAILABLE` with `cause:"CAPABILITY_DISABLED"` or `cause:"PROVIDER_UNAVAILABLE"`, and `result:null`. `POLICY_VIOLATION` with `cause:"IDENTIFIER_PRESENT"` and `fields` naming the offending payload paths; the call is not dispatched and an audit event is appended. `VALIDATION_FAILED` for an unknown capability, a payload that is not an object, or a missing `correlationId`. `RATE_LIMITED` when the capability's spend ceiling for the current window is reached, with `retryAfterSeconds`. `SERVICE_DEGRADED` when the gateway itself is unreachable; the caller's deterministic path runs.
