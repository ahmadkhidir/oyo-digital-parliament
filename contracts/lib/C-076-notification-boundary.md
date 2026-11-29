---
id: C-076
status: frozen
surface: rpc
entities: [Member]
---

# C-076: Notification boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `notify.*`

**Spec anchors:** FEAT-001, FEAT-007, FEAT-011, NFR-010, `operations.md` Registration code delivery failure

**Authority:** Queues and delivers one-time codes, decision notices, appeal outcomes and session reminders. Holds a message when its channel is unavailable and retries with backoff. Never blocks the write that produced the notice.

## Request

```json
{
  "operation": "enqueue | getDeliveryState | listHeld",
  "args": {
    "channel": "sms | in_product",
    "template": "registration_code | decision_published | appeal_decided | session_reminder | data_request_outcome",
    "recipientMemberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
    "payload": { "reference": "ODP-004821", "decisionType": "commit" },
    "dedupeKey": "decision:dec_01J9ZB1C3D5E7F9G1H3J5K7LMP"
  }
}
```

## Response 201

```json
{
  "operation": "enqueue",
  "result": {
    "notificationId": "ntf_01J9ZN1P3Q5R7S9T1V3W5X7YZ",
    "channel": "sms",
    "state": "queued",
    "attempts": 0,
    "nextAttemptAt": "2026-11-25T12:00:30Z",
    "held": false
  }
}
```

A `dedupeKey` already present returns the existing notification with `state` unchanged. `held:true` means the channel is unavailable and the message is retained.

## Failure codes

`VALIDATION_FAILED` for an unknown template, channel or operation. `NOT_FOUND` when `recipientMemberId` is unknown or anonymised. `SERVICE_DEGRADED` with `cause:"SMS_CHANNEL_UNAVAILABLE"`; the notification is held, not lost, and the caller is told the notice is queued rather than failing its own write.
