---
id: C-072
status: frozen
surface: rpc
entities: [Submission, SubmissionDraft, Backing, Ward]
---

# C-072: Submission boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `submission.*`

**Spec anchors:** FEAT-003, FEAT-004, FEAT-005, `architecture.md` Submission Service

**Authority:** Owns Submission, SubmissionDraft, Backing and the duplicate check. Applies ward resolution to unresolved submissions when the ward reference resolves. Never publishes on inference output and never merges two submissions.

## Request

```json
{
  "operation": "createSubmission | getSubmission | listByWard | applyWardResolution | recordBacking | withdrawBacking | withdrawSubmission | countBackings | findSimilar",
  "args": {
    "reference": "ODP-004821",
    "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
    "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
    "body": "…",
    "clientSubmittedAt": "2026-11-19T11:58:00Z",
    "clientRecordId": "intake-2026-11-19-0042"
  }
}
```

## Response 200

```json
{
  "operation": "recordBacking",
  "result": {
    "backing": { "id": "bkg_01J9Z7F1G3H5J7K9L1M3N5P7QR", "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST", "memberId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA", "identityStateAtBacking": "checked", "wardIdAtBacking": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM", "state": "active", "createdAt": "2026-11-18T10:00:00Z" },
    "counts": { "backingCount": 55, "checkedBackingCount": 22, "countState": "published" }
  }
}
```

## Failure codes

`CONFLICT_DUPLICATE_BACKING`. `POLICY_VIOLATION` with `cause:"AUTHOR_CANNOT_BACK_OWN_SUBMISSION"` or `cause:"WARD_UNRESOLVED"`. `CONFLICT_ALREADY_DECIDED` with `cause:"DUPLICATE_CLIENT_RECORD_ID"`, which returns the existing submission rather than creating another. `NOT_FOUND`. `SERVICE_DEGRADED`.
