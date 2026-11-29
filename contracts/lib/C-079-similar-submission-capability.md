---
id: C-079
status: frozen
surface: rpc
entities: [Submission, Ward]
---

# C-079: `similar_submission` capability

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `inference.invoke` with `capability:"similar_submission"`

**Spec anchors:** FEAT-003, NFR-050, NFR-012, EVT-011, EVT-038, EVT-039, EVT-040, EVT-041, `screens/06-submission-form.md`

**Authority:** Ranks existing published submissions in the same ward against a draft. Returns at most three. Never merges, hides, blocks or edits a submission.

## Request

```json
{
  "capability": "similar_submission",
  "modelVersion": "odp-sim-2026-08-1",
  "timeoutMs": 1500,
  "costCeilingMicrosPerThousand": 50000,
  "payload": {
    "draftBody": "The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.",
    "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
    "type": "proposal",
    "pillar": "infrastructure",
    "candidateLimit": 3
  }
}
```

## Response 200

```json
{
  "capability": "similar_submission",
  "modelVersion": "odp-sim-2026-08-1",
  "outcome": "ok",
  "latencyMs": 412,
  "costMicros": 38,
  "removedFields": ["memberId", "displayName"],
  "result": {
    "candidates": [
      { "submissionId": "sub_01J9Z4P1Q2R3S4T5V6W7X8Y9ZA", "similarityScore": 0.91, "rank": 1 },
      { "submissionId": "sub_01J9Z4Q2R3S4T5V6W7X8Y9ZAB", "similarityScore": 0.74, "rank": 2 }
    ]
  }
}
```

## Failure codes

`CAPABILITY_UNAVAILABLE` with `cause:"CAPABILITY_DISABLED"` or `cause:"TIMEOUT"`, `result:null`, and the caller uses exact and near-string matching. `POLICY_VIOLATION` with `cause:"IDENTIFIER_PRESENT"`. `VALIDATION_FAILED` when `draftBody` is missing or `candidateLimit` exceeds 3. `RATE_LIMITED` at the spend ceiling.
