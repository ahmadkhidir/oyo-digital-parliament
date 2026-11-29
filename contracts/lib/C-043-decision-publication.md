---
id: C-043
status: frozen
surface: server-action
entities: [Decision, Commitment, Submission]
---

# C-043: Decision publication

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `publishDecision` on `/admin/queue/{reference}/decide`

**Spec anchors:** FEAT-007, FEAT-008, NFR-007, NFR-042, EVT-026, `screens/16-decision-composer.md`

**Authority:** Writes the Decision and, for a Commit, the Commitment in one transaction. A published decision is immutable in content; a later change is a revision under `C-044`. Invalidates the submission, register and ledger cache; appends the AuditEvent; queues the author notice. The decision stands even if the notice fails.

## Request

```json
{
  "reference": "ODP-004821",
  "decisionDraftId": "ddr_01J9ZF2H4J6K8L1M3N5P7Q9RST",
  "type": "commit",
  "reason": "The borehole is on the 2027 water programme for Ibadan North and the contractor is named in the published procurement notice.",
  "authority": null,
  "owner": "Director, Water Resources, Ibadan North",
  "costBand": "5m_to_20m",
  "targetDate": "2027-03-31",
  "pillar": "infrastructure"
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "decision": {
      "id": "dec_01J9ZB1C3D5E7F9G1H3J5K7LMP",
      "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
      "version": 1,
      "type": "commit",
      "reason": "The borehole is on the 2027 water programme for Ibadan North and the contractor is named in the published procurement notice.",
      "authority": null,
      "signatoryId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "supersedesDecisionId": null,
      "publishedAt": "2026-11-25T12:00:00Z"
    },
    "commitment": {
      "id": "com_01J9ZB2D4E6F8G1H3J5K7L9MNP",
      "decisionId": "dec_01J9ZB1C3D5E7F9G1H3J5K7LMP",
      "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
      "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
      "owner": "Director, Water Resources, Ibadan North",
      "costBand": "5m_to_20m",
      "targetDate": "2027-03-31",
      "status": "committed",
      "withdrawnByAuthor": false,
      "pillar": "infrastructure",
      "updatedAt": "2026-11-25T12:00:00Z"
    },
    "notice": { "queued": true, "channel": "sms", "deliveryState": "queued" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-25T12:00:00Z" }
}
```

For a `decline` the response carries `decision` and `commitment:null`. For a `refer` it carries `decision.authority` set and `commitment:null`.

## Failure codes

`VALIDATION_FAILED` with `fields` covering `type` (`REQUIRED`, `ENUM_MISMATCH`), `reason` (`REQUIRED`, `TOO_LONG` at 2000), `owner` (`REQUIRED` for `commit`, `TOO_LONG`), `costBand` (`REQUIRED` for `commit`, `ENUM_MISMATCH`), `targetDate` (`REQUIRED` for `commit`, `PATTERN_MISMATCH`), `pillar` (`REQUIRED` for `commit`, `ENUM_MISMATCH`), `authority` (`REQUIRED` for `refer`, `TOO_LONG`). `CONFLICT_ALREADY_DECIDED` with `meta.existingDecisionId` and a path to publish a revision. `CONFLICT_RESERVED` when a colleague's draft is live. `POLICY_VIOLATION` with `cause:"TARGET_DATE_IN_PAST"` or `cause:"DIRECTOR_APPROVAL_REQUIRED"` when the target date falls before the submission's quarter (`meta.approvalBy:"campaign_director"`). `LEGAL_HOLD` when the submission is withheld. `FORBIDDEN_ROLE`. `SERVICE_DEGRADED` with `cause:"PRIMARY_WRITE_UNAVAILABLE"`; nothing is partially written.
