---
id: C-062
status: frozen
surface: server-action
entities: [ReportCard]
---

# C-062: Report card correction

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `correctReportCard` on `/admin/report-card`

**Spec anchors:** FEAT-009, `screens/20-report-card-workbench.md`, `screens/11-quarterly-report-card.md`

**Authority:** Publishes a corrected ReportCard with `correctionOfId` pointing at the published one, marks the earlier card `superseded`, and writes a fresh set of snapshots. The earlier card remains readable. Requires the campaign director's approval.

## Request

```json
{
  "correctionOfId": "rcd_01J9ZC1D3E5F7G9H1J3K5L7MNP",
  "summaryNote": "Corrected: the delivered count was understated by six commitments recorded after the cut-off was applied.",
  "correctionReason": "Six delivery records were entered on 2 January against December delivery dates.",
  "directorApprovalReference": "dir-approval-2027-01-05"
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "reportCard": { "id": "rcd_01J9ZK1L3M5N7P9Q1R3S5T7UVW", "quarter": "2026-Q4", "status": "corrected", "correctionOfId": "rcd_01J9ZC1D3E5F7G9H1J3K5L7MNP", "publishedAt": "2027-01-06T09:00:00Z", "deliveredCount": 67, "summaryNote": "Corrected: the delivered count was understated by six commitments recorded after the cut-off was applied." },
    "superseded": { "id": "rcd_01J9ZC1D3E5F7G9H1J3K5L7MNP", "status": "superseded" },
    "wardSnapshotCount": 33
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2027-01-06T09:00:00Z" }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields` for `correctionOfId` (`REQUIRED`), `summaryNote` (`TOO_LONG`), `correctionReason` (`REQUIRED`, `TOO_LONG`), `directorApprovalReference` (`REQUIRED`). `CONFLICT_ALREADY_DECIDED` when a correction of this card already exists; correct the latest card instead. `FORBIDDEN_ROLE`. `SERVICE_DEGRADED`.
