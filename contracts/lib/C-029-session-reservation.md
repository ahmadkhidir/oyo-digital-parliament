---
id: C-029
status: frozen
surface: server-action
entities: [Reservation, Session, Member]
---

# C-029: Session reservation

## Synopsis

**Auth:** Member session

**Surface:** Server action `reserveSessionPlace` on `/sessions/{id}`

**Spec anchors:** FEAT-010, EVT-033, `screens/12-session-detail.md`

**Authority:** Creates one Reservation for one member and one session, as `reserved` or `waitlisted`. Two members reserving the last place resolve to one reservation and one waitlist position. A retry never creates a duplicate.

## Request

```json
{ "sessionId": "ses_01J9ZD1E3F5G7H9J1K3L5M7NPQ" }
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "reservation": {
      "id": "rsv_01J9ZD2F4G6H8J1K3L5M7NPQR",
      "sessionId": "ses_01J9ZD1E3F5G7H9J1K3L5M7NPQ",
      "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "status": "waitlisted",
      "waitlistPosition": 10,
      "createdAt": "2026-12-01T08:04:00Z"
    },
    "placesRemaining": 0,
    "whatToBring": "A means of identification and the reference of any submission you want to speak to."
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-12-01T08:04:00Z" }
}
```

A repeat call for the same member and session returns `200` with the existing reservation and `meta.idempotentReplay:true`.

## Failure codes

`POLICY_VIOLATION` with `cause:"SESSION_CLOSED"` or `cause:"SESSION_CANCELLED"`; the replacement session id is returned in `meta.rescheduledToId`. `NOT_FOUND`. `RATE_LIMITED`. `WRITE_QUEUED` with a durable queue entry.
