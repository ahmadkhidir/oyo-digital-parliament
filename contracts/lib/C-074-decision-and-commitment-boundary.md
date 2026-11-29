---
id: C-074
status: frozen
surface: rpc
entities: [Decision, Commitment, CommitmentStatusChange, Submission]
---

# C-074: Decision and commitment boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `record.*`

**Spec anchors:** FEAT-007, FEAT-008, FEAT-009, `architecture.md` Decision and Commitment Service

**Authority:** Owns Decision, Commitment and CommitmentStatusChange, and computes the overdue set and the answer rate from the record. A published decision is immutable in content. The overdue flag is derived from `submittedAt` and `status` and is never stored. The answer rate is computed from the record, never from an editable figure.

## Request

```json
{
  "operation": "getLiveDecision | publishDecision | reviseDecision | createCommitment | changeCommitmentStatus | listOverdue | computeAnswerRate | getCommitment",
  "args": {
    "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
    "asOf": "2026-11-25T12:00:00Z",
    "periodStart": "2026-10-01T00:00:00Z",
    "periodEnd": "2026-11-25T23:59:59Z"
  }
}
```

## Response 200

```json
{
  "operation": "computeAnswerRate",
  "result": {
    "answerRate": 0.86,
    "answeredWithin21Days": 258,
    "eligible": 300,
    "excludedOutOfArea": 41,
    "excludedWithdrawnBeforeDecision": 12,
    "withheldInDenominator": 2,
    "computedAt": "2026-11-25T12:00:00Z"
  }
}
```

## Failure codes

`CONFLICT_ALREADY_DECIDED` with `cause:"LIVE_DECISION_EXISTS"` and the existing decision id. `VALIDATION_FAILED` for missing mandatory fields per decision type. `POLICY_VIOLATION` with `cause:"TARGET_DATE_IN_PAST"`. `NOT_FOUND`. `SERVICE_DEGRADED`; a commitment count is never reconciled from a partial read.
