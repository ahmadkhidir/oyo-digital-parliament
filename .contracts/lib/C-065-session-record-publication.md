---
id: C-065
status: frozen
surface: server-action
entities: [Session, SessionQuestion]
---

# C-065: Session record publication

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `publishSessionRecord` on `/admin/sessions/{id}/compose`

**Spec anchors:** FEAT-010, EVT-035, `screens/21-session-composer.md`, `screens/12-session-detail.md`

**Authority:** Publishes the record of questions, answers and unreached questions, and sets `Session.recordPublishedAt`. Every selected question must carry an outcome. A held question is reported as a count, never as text.

## Request

```json
{ "sessionId": "ses_01J9ZD1E3F5G7H9J1K3L5M7NPQ", "correctionOfRecordAt": null }
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "session": { "id": "ses_01J9ZD1E3F5G7H9J1K3L5M7NPQ", "status": "held", "recordPublishedAt": "2027-01-20T09:00:00Z" },
    "record": { "questionsAsked": 12, "questionsAnsweredInWriting": 3, "questionsCarriedForward": 5, "questionsUnreached": 8, "questionsHeld": 1 }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2027-01-20T09:00:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `cause:"SELECTED_QUESTION_WITHOUT_OUTCOME"` and `fields` listing each `sessionQuestionId`. `CONFLICT_ALREADY_DECIDED` with `cause:"RECORD_ALREADY_PUBLISHED"`; use a correction with `correctionOfRecordAt`. `POLICY_VIOLATION` with `cause:"SESSION_NOT_HELD"` when the session has not taken place and was not cancelled. `FORBIDDEN_ROLE`. `SERVICE_DEGRADED`.
