---
id: C-044
status: frozen
surface: server-action
entities: [Decision, Commitment, Submission]
---

# C-044: Decision revision

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `reviseDecision` on `/admin/queue/{reference}/decide`

**Spec anchors:** FEAT-007, `screens/16-decision-composer.md`, `screens/07-submission-detail.md`

**Authority:** Publishes a new Decision with `version` incremented and `supersedesDecisionId` set to the live decision. The earlier version remains readable and marked superseded. A revised Commit updates the existing Commitment rather than creating a second one.

## Request

```json
{
  "supersedesDecisionId": "dec_01J9ZB1C3D5E7F9G1H3J5K7LMP",
  "type": "commit",
  "reason": "The programme slipped to the second quarter; the revised date reflects the appropriation line.",
  "owner": "Director, Water Resources, Ibadan North",
  "costBand": "5m_to_20m",
  "targetDate": "2027-06-30",
  "pillar": "infrastructure",
  "authority": null
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "decision": { "id": "dec_01J9ZG3J5K7L9M1N3P5Q7R9STU", "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST", "version": 2, "type": "commit", "reason": "The programme slipped to the second quarter; the revised date reflects the appropriation line.", "authority": null, "signatoryId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP", "supersedesDecisionId": "dec_01J9ZB1C3D5E7F9G1H3J5K7LMP", "publishedAt": "2026-12-02T09:00:00Z" },
    "commitment": { "id": "com_01J9ZB2D4E6F8G1H3J5K7L9MNP", "targetDate": "2027-06-30", "status": "committed", "updatedAt": "2026-12-02T09:00:00Z" },
    "supersededDecisionRetained": true
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-12-02T09:00:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` as in `C-043`. `NOT_FOUND` when `supersedesDecisionId` is not the live decision for this submission. `CONFLICT_ALREADY_DECIDED` with `cause:"STALE_SUPERSESSION"` when a newer version already exists. `FORBIDDEN_ROLE`. `SERVICE_DEGRADED`.
