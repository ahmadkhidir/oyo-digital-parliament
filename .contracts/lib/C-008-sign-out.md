---
id: C-008
status: frozen
surface: server-action
entities: [Member]
---

# C-008: Sign-out

## Synopsis

**Auth:** Member session

**Surface:** Server action `signOut`

**Spec anchors:** NFR-026, `screens/13-my-record.md`

**Authority:** Ends the current session only. Does not revoke another device's session.

## Request

no body. The action takes no argument, signs out the session that carries the cookie, and cannot name another session or a device.

## Response 204

no body; the session cookie is cleared with `Max-Age=0`.

## Failure codes

`UNAUTHENTICATED` when no session exists. `FORBIDDEN_ROLE` when a staff session attempts the member-only endpoint.
