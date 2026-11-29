---
id: C-045
status: frozen
surface: server-action
entities: [Commitment, CommitmentStatusChange]
---

# C-045: Commitment status change

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `changeCommitmentStatus`

**Spec anchors:** FEAT-007, FEAT-009, EVT-028, `screens/08-commitment-register.md`, `screens/11-quarterly-report-card.md`

**Authority:** Moves a Commitment between `committed`, `delivered`, `slipped` and `dropped`, writes a CommitmentStatusChange, and sets `statusReason`. A dropped commitment stays in the register with its reason. Never deletes a commitment.

## Request

```json
{
  "commitmentId": "com_01J9ZB2D4E6F8G1H3J5K7L9MNP",
  "toStatus": "slipped",
  "reason": "The appropriation line was not released in the first quarter.",
  "changedAt": null
}
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "commitment": { "id": "com_01J9ZB2D4E6F8G1H3J5K7L9MNP", "status": "slipped", "statusReason": "The appropriation line was not released in the first quarter.", "updatedAt": "2026-12-19T10:00:00Z" },
    "statusChange": {
      "id": "csc_01J9ZG4K6L8M1N3P5Q7R9S1TUV",
      "commitmentId": "com_01J9ZB2D4E6F8G1H3J5K7L9MNP",
      "fromStatus": "committed",
      "toStatus": "slipped",
      "reason": "The appropriation line was not released in the first quarter.",
      "changedById": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "changedAt": "2026-12-19T10:00:00Z"
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-12-19T10:00:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields` for `toStatus` (`REQUIRED`, `ENUM_MISMATCH`) and `reason` (`REQUIRED` when `toStatus` is `slipped` or `dropped`, `TOO_LONG`). `CONFLICT_ALREADY_DECIDED` with `cause:"STATUS_UNCHANGED"`. `NOT_FOUND`. `FORBIDDEN_ROLE`.
