---
id: C-033
status: frozen
surface: server-action
entities: [Member]
---

# C-033: Profile correction

## Synopsis

**Auth:** Member session

**Surface:** Server action `correctMyDetails` on `/me`

**Spec anchors:** FEAT-012, NFR-040, `screens/13-my-record.md`

**Authority:** Corrects `displayName`, `fullName` and `locale` on the caller's own Member row. Never rewrites the public record: earlier comments and submissions keep the display name attributed at the time of writing, with a note.

## Request

```json
{
  "displayName": "Seun Adeyemi",
  "fullName": "Oluwaseun Adeyemi",
  "locale": "yo-NG"
}
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "member": { "id": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA", "displayName": "Seun Adeyemi", "fullName": "Oluwaseun Adeyemi", "locale": "yo-NG" },
    "previousDisplayNameRetainedOn": { "submissions": 2, "comments": 5 }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-21T07:00:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields` for `displayName` (`REQUIRED`, `TOO_LONG` at 60, `ALREADY_SET` when disambiguation is needed), `fullName` (`REQUIRED`, `TOO_LONG` at 160), `locale` (`ENUM_MISMATCH`). `RATE_LIMITED` on repeated display-name changes. `SERVICE_DEGRADED` with `cause:"IDENTITY_STORE_UNAVAILABLE"`.
