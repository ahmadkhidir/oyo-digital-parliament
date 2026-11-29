---
id: C-077
status: frozen
surface: rpc
entities: [AuditEvent]
---

# C-077: Audit and analytics boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `audit.*` and `analytics.*`

**Spec anchors:** NFR-028, NFR-040, `analytics.md` Analytics Data Governance, `operations.md` Admin & Governance

**Authority:** Appends audit events and emits product events. The audit log is append-only: no update and no delete operation exists on this boundary, so `audit.append` is the only verb that writes it. Analytics events carry a pseudonymous `user_id` and never a name, telephone number, ward description or free text. The external reviewer may read the access log but never event content. The caller is the authenticated service credential and never a component named inside `args`; the permitted emitter list is operator configuration, not a value a caller may assert.

## Request

four operations, each with its own argument shape. `args` carries only what the named operation needs, and an undeclared key is refused rather than ignored.

`audit.append` — `args` is exactly the `C-090` request, with `correlationId` travelling beside the entity rather than on it:

```json
{
  "operation": "audit.append",
  "args": {
    "actorId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
    "actorRole": "response_staff",
    "action": "decision.published",
    "entityType": "Decision",
    "entityId": "dec_01J9ZB1C3D5E7F9G1H3J5K7LMP",
    "reason": "Commit published against ODP-004821.",
    "occurredAt": "2026-11-25T12:00:00Z",
    "correlationId": "req_01J9Z6M2V4"
  }
}
```

`analytics.emit` — `args` is exactly the `C-089` envelope, in `C-089`'s own spelling:

```json
{
  "operation": "analytics.emit",
  "args": {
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
}
```

The event name is always `event_name`, spelled as `analytics.md` tabulates it; `eventName` is not an accepted spelling and this boundary keeps no camel-case alias. The split is by owner, not by operation: an audit property keeps the `schema.md` spelling (`actorId`, `correlationId`) and an analytics property keeps the `analytics.md` spelling (`event_name`, `correlation_id`).

`audit.readAccessLog`:

```json
{ "operation": "audit.readAccessLog", "args": { "since": "2026-11-01T00:00:00Z", "limit": 20 } }
```

`since` is optional and inclusive; `limit` defaults to 20 and is refused outside 1–50, per the `C-001` pagination convention.

`analytics.replaceUserToken`:

```json
{ "operation": "analytics.replaceUserToken", "args": { "userId": "usr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA" } }
```

## Response 201 (`audit.append`, `analytics.emit`) and 200 (`audit.readAccessLog`, `analytics.replaceUserToken`)

the answer frames the operation's own result, and each operation returns one shape and only that shape.

```json
{
  "ok": true,
  "operation": "audit.append",
  "result": { "ok": true, "id": "aud_01J9ZN2Q4R6S8T1V3W5X7Y9ZA", "appended": true, "sequence": 184223, "occurredAt": "2026-11-25T12:00:00Z" }
}
```

The `audit.append` result is the `C-090` response: the identifier field is `id`, there is no `auditEventId` spelling on either surface, and there is no `personalDataPresent` flag because an event carrying personal data is refused rather than accepted with a marker.

```json
{
  "ok": true,
  "operation": "analytics.emit",
  "result": { "ok": true, "accepted": true, "event_id": "evt_01J9ZQ1R3S5T7V9W1X3Y5Z7AB", "storedAt": "2026-11-25T12:00:00Z" }
}
```

The `analytics.emit` result is the `C-089` response: `accepted`, `event_id` and `storedAt`, with the boundary's `ok` carried with it. `ok` appears at both levels on every successful answer because the outer flag answers the call and the inner one is the operation's own value; a caller may read either.

```json
{
  "ok": true,
  "operation": "audit.readAccessLog",
  "result": {
    "ok": true,
    "entries": [
      { "auditEventId": "aud_01J9ZN2Q4R6S8T1V3W5X7Y9ZA", "actorId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP", "actorRole": "operator", "action": "member_data.read", "occurredAt": "2026-11-25T11:40:00Z" }
    ],
    "nextCursor": null
  }
}
```

One entry per recorded read, export or refusal; `auditEventId` names the entry being read, so it is the one place where the access-log field name differs from `C-090`'s response `id`. `reason` and `entityId` are deliberately absent, because the reason can quote the text of a held item and the target can name a submission whose author asked for deletion. `nextCursor` is `null` on the last page, per `C-001`.

```json
{
  "ok": true,
  "operation": "analytics.replaceUserToken",
  "result": { "ok": true, "userIdToken": "tok_01J9ZR3S5T7V9W1X3Y5Z7AB2C", "replacedEvents": 412 }
}
```

`userIdToken` is the non-reversible token now stored in place of the identifier, and `replacedEvents` is how many stored events it replaced. The operation is idempotent: the same `userId` derives the same token on every attempt, so a retry reports the replacement rather than issuing a second token. The caller appends `member_data.deleted` (`C-090`) after this returns; `analytics.md` makes the deletion complete only when the analytics store and the audit log both confirm.

## Failure codes

one taxonomy across the four operations. `VALIDATION_FAILED` with `cause:"OPERATION_UNKNOWN"` and `fields:{"operation":"ENUM_MISMATCH"}` for any operation outside the four, including `audit.update` and `audit.delete`, because neither operation exists; `cause:"ARGS_MALFORMED"` with `fields:{"args":"REQUIRED"}` when `args` is not an object; and `cause:"AUDIT_EVENT_INVALID"` or `cause:"EVENT_ENVELOPE_INVALID"` with the field map from `C-090` or `C-089` when a property is missing, mistyped or outside its declared range. `VALIDATION_FAILED` with `cause:"ACCESS_LOG_LIMIT_OUT_OF_BAND"` and `fields:{"limit":"OUT_OF_BAND"}` when `limit` is outside 1–50, and with `cause:"USER_ID_INVALID"` and `fields:{"userId":"REQUIRED"}` or `"PATTERN_MISMATCH"` when `userId` is absent or not in the `C-001` form. `POLICY_VIOLATION` with `cause:"PERSONAL_DATA_IN_AUDIT_REASON"` or `cause:"PERSONAL_DATA_IN_EVENT"` when a property carries a name, telephone number, ward description or free text; the record is rejected, not redacted. `FORBIDDEN_ROLE` with `cause:"COMPONENT_NOT_PERMITTED"` when the authenticated component is not on the analytics emitter list. `SERVICE_DEGRADED` with `cause:"AUDIT_APPEND_FAILED"`, `cause:"ANALYTICS_STORE_UNAVAILABLE"` or `cause:"ACCESS_LOG_UNAVAILABLE"`; a failed audit append fails the originating write, because an unaudited state change is not permitted, while a failed emit is buffered and retried by its caller and never fails the write that produced it.
