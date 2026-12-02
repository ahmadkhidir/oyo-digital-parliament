---
id: C-075
status: frozen-revision-1
surface: rpc
entities: [Ward, Commitment, Submission, Decision, ReportCard, WardReportSnapshot, WardPillarSnapshot, Attachment]
---

# C-075: Reporting boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `reporting.*`

**Spec anchors:** FEAT-008, FEAT-009, FEAT-015, NFR-002, NFR-003, NFR-030, `architecture.md` Reporting Service, `screens/07-submission-detail.md`

**Authority:** Produces the cached public record: the register, the ledger, the ward report and the card. Applies the suppression rule (a cell below five is suppressed and says so). Serves its last good output when the primary store is unavailable.

Invalidates the cached page and every cached variant of an attachment's media when a submission is withheld, taken down, restored, or its media deleted under a legal duty. The invalidation is confirmed before the legal decision returns, so a cached thumbnail never outlives the takedown. A media cache key is built from the attachment identifier and the variant, never from a storage reference, a filename or any media content.

## Request

```json
{
  "operation": "getCommitmentRegister | getLedgerPage | getWardReport | getReportCard | buildSnapshots | invalidatePublicPage | invalidateMedia",
  "args": {
    "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
    "quarter": "2026-Q4",
    "month": "2026-11",
    "page": { "cursor": null, "limit": 20 },
    "cacheKey": "ward:wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM:2026-Q4",
    "attachmentId": "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA",
    "variants": ["media", "thumbnail", "poster"]
  }
}
```

`invalidateMedia` takes `attachmentId` and, optionally, `variants`; when `variants` is absent every variant is invalidated. The cache key it removes is built as `media:` followed by the attachment identifier and the variant, for example `media:att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA:thumbnail`.

## Response 200

```json
{
  "operation": "getWardReport",
  "result": {
    "basis": "snapshot",
    "generatedAt": "2027-01-02T05:00:00Z",
    "counters": { "submissions": 63, "decisions": 51, "commitments": 22, "overdue": 4 },
    "suppressedCells": 1,
    "cache": { "key": "ward:wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM:2026-Q4", "hit": true, "expiresAt": "2027-01-02T06:00:00Z" }
  }
}
```

```json
{
  "operation": "invalidateMedia",
  "result": {
    "attachmentId": "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA",
    "invalidatedVariants": ["media", "thumbnail", "poster"],
    "cacheKeysRemoved": 3,
    "completedAt": "2026-11-19T11:00:00Z"
  }
}
```

`invalidatedVariants` names the variants whose entries were removed and `cacheKeysRemoved` counts them. The result carries no media content and no storage reference.

## Failure codes

`NOT_FOUND` for an unknown ward, quarter or attachment. `VALIDATION_FAILED` for an unknown operation, a malformed quarter, or a variant outside `media`, `thumbnail` and `poster`. `SERVICE_DEGRADED` with the last generated output and its `generatedAt`; a suppressed cell is always `null`, never zero. `SERVICE_DEGRADED` with `cause:"CACHE_UNAVAILABLE"` when `invalidateMedia` cannot confirm the removal; the legal decision does not complete until the invalidation is confirmed, because a cached copy that outlives the takedown defeats it.
