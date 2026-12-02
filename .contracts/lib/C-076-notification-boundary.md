---
id: C-076
status: frozen-revision-1
surface: rpc
entities: [Member]
---

# C-076: Notification boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `notify.*`

**Spec anchors:** FEAT-001, FEAT-007, FEAT-011, FEAT-015, NFR-010, EVT-050, EVT-051, EVT-052, EVT-053, `operations.md` Registration code delivery failure

**Authority:** Queues and delivers one-time codes, decision notices, appeal outcomes, session reminders, data-request outcomes and the author notice for a submission carrying media. Holds a message when its channel is unavailable and retries with backoff. Never blocks the write that produced the notice.

The media notice tells the author that a safety scan held the submission, or that a legal decision withheld, took down, restored or deleted its media. It carries the public reference and the outcome as enum tokens, never media content, a filename, a storage reference, alt text, a caption or a public note; the rendered copy is built from the outcome and the record.

## Request

```json
{
  "operation": "enqueue | getDeliveryState | listHeld",
  "args": {
    "channel": "sms | in_product",
    "template": "registration_code | decision_published | appeal_decided | session_reminder | data_request_outcome | media_decision",
    "recipientMemberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
    "payload": { "reference": "ODP-004821", "outcome": "withheld", "reasonCategory": "content_standards" },
    "dedupeKey": "media:ODP-004821:withheld:2026-11-19"
  }
}
```

`media_decision` carries `reference`, `outcome` (`held`, `withheld`, `takedown`, `restored` or `deleted`) and, when a legal decision set one, `reasonCategory`; every other template keeps the payload keys its notice needs. The `dedupeKey` names the record and the outcome, never a person or a media item.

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

`VALIDATION_FAILED` for an unknown template, channel or operation, or for a `media_decision` payload outside the declared keys. `NOT_FOUND` when `recipientMemberId` is unknown or anonymised. `SERVICE_DEGRADED` with `cause:"SMS_CHANNEL_UNAVAILABLE"`; the notification is held, not lost, and the caller is told the notice is queued rather than failing its own write.
