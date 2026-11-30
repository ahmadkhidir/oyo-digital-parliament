---
id: C-012
status: frozen
surface: server-action
entities: [SubmissionDraft, Submission, Member, Ward]
---

# C-012: Submission draft save

## Synopsis

**Auth:** Member session

**Surface:** Server action `saveSubmissionDraft` on `/submit`; transport `PUT /api/submission-drafts/{draftId}` for a subsequent save

**Spec anchors:** FEAT-003, EVT-010, `screens/06-submission-form.md`

**Authority:** Holds a private SubmissionDraft. Never publishes, never becomes public, and never appears in search.

## Request

```json
{
  "draftId": null,
  "type": "proposal",
  "body": "The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.",
  "pillar": "infrastructure",
  "locationText": "Agbowo market, behind the express",
  "locationScope": "in_state",
  "costBand": "5m_to_20m",
  "responsibleAuthority": "Ibadan North Local Government",
  "containsNamedEntity": false,
  "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
  "wardStatus": "resolved"
}
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "id": "sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST",
    "authorId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
    "status": "draft",
    "createdAt": "2026-11-18T09:30:00Z",
    "updatedAt": "2026-11-18T09:30:00Z",
    "expiresAt": "2026-12-18T09:30:00Z"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:30:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields` for `type` (`ENUM_MISMATCH`), `body` (`TOO_LONG` at 2000), `pillar` (`ENUM_MISMATCH`), `locationText` (`TOO_LONG` at 300), `costBand` (`ENUM_MISMATCH`), `responsibleAuthority` (`TOO_LONG` at 200). `FORBIDDEN_ROLE` when the draft belongs to another member. `NOT_FOUND` when `draftId` is unknown or expired. `WRITE_QUEUED` when the primary store is unavailable.
