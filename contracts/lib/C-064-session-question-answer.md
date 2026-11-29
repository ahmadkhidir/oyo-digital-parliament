---
id: C-064
status: frozen
surface: server-action
entities: [SessionQuestion, Session]
---

# C-064: Session question answer

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `answerSessionQuestion` on `/admin/sessions/{id}/compose`

**Spec anchors:** FEAT-010, `screens/21-session-composer.md`

**Authority:** Records the answer text and the outcome for a selected question. Before publication a later answer replaces an earlier one; after publication a correction is recorded instead of an overwrite.

## Request

```json
{
  "sessionId": "ses_01J9ZD1E3F5G7H9J1K3L5M7NPQ",
  "sessionQuestionId": "sqt_01J9ZD3G5H7J9K1L3M5N7P9QRS",
  "answerText": "The contract was advertised on the state procurement portal on 4 October; the notice is attached to the record.",
  "outcome": "asked"
}
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "sessionQuestion": {
      "id": "sqt_01J9ZD3G5H7J9K1L3M5N7P9QRS",
      "outcome": "asked",
      "answerText": "The contract was advertised on the state procurement portal on 4 October; the notice is attached to the record.",
      "answeredById": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
      "answeredAt": "2027-01-16T13:20:00Z"
    },
    "remainingSelectedWithoutOutcome": 0
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2027-01-16T13:20:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields` for `outcome` (`REQUIRED`, `ENUM_MISMATCH`) and `answerText` (`REQUIRED` for `asked` and `answered_in_writing`, `TOO_LONG` at 2000). `POLICY_VIOLATION` with `cause:"QUESTION_NOT_SELECTED"`. `NOT_FOUND`. `FORBIDDEN_ROLE`.
