---
id: C-075
status: frozen
surface: rpc
entities: [Ward, Commitment, Submission, Decision, ReportCard, WardReportSnapshot, WardPillarSnapshot]
---

# C-075: Reporting boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `reporting.*`

**Spec anchors:** FEAT-008, FEAT-009, NFR-002, NFR-003, `architecture.md` Reporting Service

**Authority:** Produces the cached public record: the register, the ledger, the ward report and the card. Applies the suppression rule (a cell below five is suppressed and says so). Serves its last good output when the primary store is unavailable.

## Request

```json
{
  "operation": "getCommitmentRegister | getLedgerPage | getWardReport | getReportCard | buildSnapshots | invalidatePublicPage",
  "args": {
    "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
    "quarter": "2026-Q4",
    "month": "2026-11",
    "page": { "cursor": null, "limit": 20 },
    "cacheKey": "ward:wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM:2026-Q4"
  }
}
```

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

## Failure codes

`NOT_FOUND` for an unknown ward or quarter. `VALIDATION_FAILED` for an unknown operation or a malformed quarter. `SERVICE_DEGRADED` with the last generated output and its `generatedAt`; a suppressed cell is always `null`, never zero.
