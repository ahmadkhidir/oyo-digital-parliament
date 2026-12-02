---
id: C-090
status: frozen-revision-2
surface: rpc
entities: [AuditEvent]
---

# C-090: Audit event envelope

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `audit.append`

**Spec anchors:** NFR-028, NFR-030, FEAT-015, `schema.md` AuditEvent, `operations.md` Admin & Governance, `analytics.md` Deletion propagation

**Authority:** Records every state change with actor, target, action, time and reason, in an append-only store. Retention is 24 months. The external reviewer and the operator may read it; no component may update or delete an entry. A deletion request is not complete until the analytics store and this log both confirm. A refused member-data read is recorded as a refusal.

## Request

```json
{
  "id": "aud_01J9ZN2Q4R6S8T1V3W5X7Y9ZA",
  "actorId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP",
  "actorRole": "response_staff",
  "action": "decision.published",
  "entityType": "Decision",
  "entityId": "dec_01J9ZB1C3D5E7F9G1H3J5K7LMP",
  "reason": "Commit published against ODP-004821.",
  "occurredAt": "2026-11-25T12:00:00Z",
  "correlationId": "req_01J9Z6M2V4"
}
```

`actorId` references a Member or StaffUser, or the `sys_` system actor a scheduled job acts as; `actorRole` is `system` when it does. `actorRole` is one of `member`, `ward_organiser`, `response_staff`, `moderator`, `external_reviewer`, `legal_reviewer`, `operator`, `system`. `action` is a stable verb such as `member.registered`, `identity_state.changed`, `decision.published`, `decision.revised`, `staff.sign_in_started`, `staff.signed_in`, `staff.sign_in_refused`, `staff.second_factor_enrolled`, `staff.recovery_code_used`, `staff.signed_out`, `staff.credential_reset`, `staff.credential_reset_refused`, `comment.removed`, `comment.restored`, `legal.takedown`, `media.accepted`, `media.scan_held`, `media.deleted_under_legal_duty`, `member_data.read`, `member_data.read_refused`, `member_data.export`, `member_data.deleted`, `ward.resolved`, `residence.reviewed`, `data_request.completed`, `flag.changed`, `role.changed`, `handover.completed`.

A media action names the Attachment as `entityType` and its `att_` identifier as `entityId`. `media.accepted` records the attachment's creation; `media.scan_held` records the attachment's scan match and the submission hold it caused in one append, with the submission reference named in `reason`; `media.deleted_under_legal_duty` records the stored media's removal after the legal decision. `reason` never reproduces media content, a filename, alt text, a caption, a checksum or a storage reference.

`correlationId` is the request identifier from `C-001` in its `req_` form, not a property of the record: `schema.md` declares no such field on `AuditEvent`, and adding one here would be a schema change rather than a contract change. The append therefore carries it beside the entity, the log stores it with the row, and no read returns it as part of the event. `actorId` and `entityId` take the `C-001` identifier form, each with the prefix of the entity it names (`mbr_`, `stf_`, `sys_`, `dec_`, `sub_`, `cmt_` and so on).

## Response 201

```json
{
  "id": "aud_01J9ZN2Q4R6S8T1V3W5X7Y9ZA",
  "appended": true,
  "sequence": 184223,
  "occurredAt": "2026-11-25T12:00:00Z"
}
```

`id` is the identifier of the record just written and `sequence` is its position in the append-only log. `C-077` returns this shape unchanged as its `result` for `audit.append`, so the field is `id` on both surfaces and there is no second spelling of it.

## Failure codes

`VALIDATION_FAILED` with `fields` for `id`, `actorId`, `actorRole`, `action`, `entityType`, `entityId`, `occurredAt` or `correlationId` when missing or malformed, and for any key the envelope does not declare (`UNKNOWN_FIELD`). `POLICY_VIOLATION` with `cause:"PERSONAL_DATA_IN_AUDIT_REASON"` when `reason` reproduces a name, telephone number or the text of a held item, or `cause:"MEDIA_CONTENT_IN_AUDIT_REASON"` when it reproduces media content, a filename, alt text, a caption, a checksum or a storage reference; the append is refused so the log cannot become a second copy of the data it protects. There is no update and no delete operation: a caller that names one is refused at the boundary with `VALIDATION_FAILED` and `cause:"OPERATION_UNKNOWN"` (`C-077`), because no second verb exists to serve it. `SERVICE_DEGRADED`; a failed append fails the originating state change, and the change is not committed.
