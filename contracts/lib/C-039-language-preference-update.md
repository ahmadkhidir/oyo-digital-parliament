---
id: C-039
status: frozen
surface: server-action
entities: [Member, PendingRegistration]
---

# C-039: Language preference update

## Synopsis

**Auth:** Public

**Surface:** Server action `setLocale`

**Spec anchors:** FEAT-012, `screens.md` Footer, `screens/13-my-record.md`

**Authority:** Stores the choice against the Member when signed in, and in the session when signed out. An anonymous choice is applied to the PendingRegistration at `C-002`. Never changes stored content.

## Request

```json
{ "locale": "yo-NG" }
```

## Response 200

```json
{
  "ok": true,
  "data": { "locale": "yo-NG", "scope": "member", "appliedAt": "2026-11-21T07:30:00Z" },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-21T07:30:00Z" }
}
```

When signed out, `scope` is `"session"` and no Member row is written.

## Failure codes

`VALIDATION_FAILED` with `fields:{"locale":["REQUIRED","ENUM_MISMATCH"]}`.
