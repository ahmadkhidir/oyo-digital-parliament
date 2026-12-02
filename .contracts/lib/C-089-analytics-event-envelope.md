---
id: C-089
status: frozen-revision-2
surface: rpc
entities: []
---

# C-089: Analytics event envelope

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `analytics.emit`

**Spec anchors:** EVT-001–EVT-053, FEAT-015, `analytics.md`, NFR-040, NFR-045

**Authority:** Carries product events to the analytics platform. No event carries a name, a telephone number, a ward description or any free text. `user_id` is pseudonymous and absent before registration. No optional analytics exists, so no event is consent-gated, and the privacy notice says so in those words. Raw events are retained 26 months and then aggregated; a deletion request replaces `user_id` with a non-reversible token so historical counts survive.

## Request

```json
{
  "event_name": "decision_published",
  "event_id": "evt_01J9ZQ1R3S5T7V9W1X3Y5Z7AB",
  "occurred_at": "2026-11-25T12:00:00Z",
  "user_id": "usr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
  "anonymous_id": null,
  "session_id": "ses_01J9ZQ2S4T6V8W1X3Y5Z7AB",
  "platform": "web",
  "app_version": "2026.11.3",
  "locale": "en-NG",
  "correlation_id": "req_01J9Z6M2V4",
  "properties": { "decision_type": "commit", "days_since_submission": 7, "version": 1 }
}
```

Common properties on every event are exactly `event_id`, `occurred_at`, `user_id`, `anonymous_id`, `session_id`, `platform`, `app_version`, `locale`, with `correlation_id` required on the four model events and on any failure event. Each `event_name` is one of the EVT-### names and carries only the key properties tabulated for it in `analytics.md`. Field names here are the `analytics.md` spelling in lower snake case throughout: `event_name`, `correlation_id`, `user_id`. `C-077`, the boundary that carries this envelope, accepts no other spelling and keeps no camel-case alias, so the tabulated name is the only name an emitter can send.

EVT-049 to EVT-053 carry only the keys `analytics.md` tabulates for each: `attachment_kind`, `content_type`, `byte_size_band`, `duration_seconds`, `position`, `match_class`, `reason_category`, `case_type` and `days_withheld`. `match_class`, `reason_category` and `case_type` are enum tokens, not prose. No media event carries media content, a filename, a storage reference, alt text, a caption, a checksum or a public note.

A scheduled run has no member or staff identity. Its envelope carries `user_id: null` and sets `anonymous_id` to the run's opaque `sys_` subject, which names no person, joins no member and is never a member or staff identifier. `C-001` records the `sys_` prefix.

## Response 201

```json
{
  "accepted": true,
  "event_id": "evt_01J9ZQ1R3S5T7V9W1X3Y5Z7AB",
  "storedAt": "2026-11-25T12:00:00Z"
}
```

`C-077` returns this shape as its `result` for `analytics.emit`; the two cannot drift apart because the boundary nests the envelope's answer rather than restating it.

## Failure codes

`VALIDATION_FAILED` for a missing common property, an unknown `event_name`, or a key property outside the taxonomy (`fields` names each). `POLICY_VIOLATION` with `cause:"PERSONAL_DATA_IN_EVENT"` when a property carries a name, telephone number, ward description, submission text, comment text or extracted budget line; the event is rejected, not redacted. `SERVICE_DEGRADED` when the analytics platform is unreachable: the event is buffered and retried, and the originating write is not failed, because analytics is a low-criticality path.
