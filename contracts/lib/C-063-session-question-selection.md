---
id: C-063
status: frozen
surface: server-action
entities: [SessionQuestion, Session]
---

# C-063: Session question selection

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `selectSessionQuestion` on `/admin/sessions/{id}/compose`

**Spec anchors:** FEAT-010, `screens/21-session-composer.md`

**Authority:** Marks a SessionQuestion `selected` and records who selected it and when. A question held for legal review cannot be selected until the review clears.

## Request

```json
{ "sessionId": "ses_01J9ZD1E3F5G7H9J1K3L5M7NPQ", "sessionQuestionId": "sqt_01J9ZD3G5H7J9K1L3M5N7P9QRS", "selected": true }
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "sessionQuestion": { "id": "sqt_01J9ZD3G5H7J9K1L3M5N7P9QRS", "selected": true, "selectedById": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP", "selectedAt": "2027-01-16T13:00:00Z", "outcome": "not_reached" },
    "selectedCount": 12,
    "questionsReceived": 48
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2027-01-16T13:00:00Z" }
}
```

## Failure codes

`POLICY_VIOLATION` with `cause:"QUESTION_HELD_FOR_LEGAL_REVIEW"` or `cause:"SESSION_CANCELLED"`. `CONFLICT_ALREADY_DECIDED` with `cause:"RECORD_ALREADY_PUBLISHED"`. `NOT_FOUND`. `FORBIDDEN_ROLE`.
