---
id: C-041
status: frozen
surface: server-action
entities: [DecisionDraft, Decision, Submission, StaffUser]
---

# C-041: Decision reservation

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `reserveDecisionDraft` on `/admin/queue/{reference}/decide`

**Spec anchors:** FEAT-007, EVT-048, `screens/16-decision-composer.md`

**Authority:** Creates or updates one DecisionDraft held by the caller for twenty-four hours. Reserves the case so a colleague cannot publish a competing answer. Does not decide anything.

## Request

```json
{
  "reference": "ODP-004821",
  "type": "commit",
  "reason": "The borehole is on the 2027 water programme for Ibadan North.",
  "owner": "Director, Water Resources, Ibadan North",
  "costBand": "5m_to_20m",
  "targetDate": "2027-03-31",
  "pillar": "infrastructure",
  "authority": null
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "decisionDraft": {
      "id": "ddr_01J9ZF2H4J6K8L1M3N5P7Q9RST",
      "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
      "staffId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "type": "commit",
      "reservedUntil": "2026-11-26T10:00:00Z",
      "createdAt": "2026-11-25T10:00:00Z",
      "updatedAt": "2026-11-25T10:00:00Z"
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-25T10:00:00Z" }
}
```

## Failure codes

`CONFLICT_RESERVED` with `fields:{"submissionId":"ALREADY_SET"}` and `meta` carrying `holderStaffId`, `holderDisplayName` and `reservedUntil`, when a colleague's reservation is live. `CONFLICT_ALREADY_DECIDED` with `meta.existingDecisionId` when a live decision already exists and the caller has not opened a revision. `VALIDATION_FAILED` with `fields` for `type` (`ENUM_MISMATCH`), `reason` (`TOO_LONG`), `costBand` (`ENUM_MISMATCH`), `targetDate` (`PATTERN_MISMATCH`), `pillar` (`ENUM_MISMATCH`). `LEGAL_HOLD`. `FORBIDDEN_ROLE`.
