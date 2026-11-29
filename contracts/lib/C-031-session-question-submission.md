---
id: C-031
status: frozen
surface: server-action
entities: [SessionQuestion, Session, Member]
---

# C-031: Session question submission

## Synopsis

**Auth:** Member session

**Surface:** Server action `submitSessionQuestion` on `/sessions/{id}`

**Spec anchors:** FEAT-010, EVT-034, `screens/12-session-detail.md`

**Authority:** Creates a SessionQuestion with `selected:false` and `outcome:"not_reached"` until a staff member selects and answers it. A question naming a person or company in an allegation is held for legal review and cannot be selected.

## Request

```json
{ "sessionId": "ses_01J9ZD1E3F5G7H9J1K3L5M7NPQ", "questionText": "Why was the Agbowo water contract not advertised in the ward?" }
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "sessionQuestion": {
      "id": "sqt_01J9ZD3G5H7J9K1L3M5N7P9QRS",
      "sessionId": "ses_01J9ZD1E3F5G7H9J1K3L5M7NPQ",
      "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "questionText": "Why was the Agbowo water contract not advertised in the ward?",
      "selected": false,
      "outcome": "not_reached",
      "createdAt": "2026-12-01T08:30:00Z"
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-12-01T08:30:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields:{"questionText":["REQUIRED","TOO_LONG"]}`. `POLICY_VIOLATION` with `cause:"SESSION_CLOSED"` when the session has taken place and its record published. `NOT_FOUND`. `RATE_LIMITED`. `WRITE_QUEUED`.
