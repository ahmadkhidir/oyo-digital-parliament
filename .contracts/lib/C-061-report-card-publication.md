---
id: C-061
status: frozen
surface: server-action
entities: [ReportCard, WardReportSnapshot, WardPillarSnapshot]
---

# C-061: Report card publication

## Synopsis

**Auth:** Staff session (response_staff)

**Surface:** Server action `publishReportCard` on `/admin/report-card`

**Spec anchors:** FEAT-009, EVT-032, NFR-042, `screens/20-report-card-workbench.md`, `screens/11-quarterly-report-card.md`

**Authority:** Freezes the quarter into a ReportCard and its WardReportSnapshot and WardPillarSnapshot rows, and publishes it. A published card is immutable; a later change is a correction under `C-062`. A commitment without a confirmed match is published as unmatched, never guessed.

## Request

```json
{
  "quarter": "2026-Q4",
  "cutOffAt": "2026-12-31T23:59:59Z",
  "summaryNote": "Two thirds of the quarter's commitments are on schedule; the water programme slipped in three wards."
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "reportCard": {
      "id": "rcd_01J9ZC1D3E5F7G9H1J3K5L7MNP",
      "quarter": "2026-Q4",
      "cutOffAt": "2026-12-31T23:59:59Z",
      "publishedAt": "2027-01-02T06:00:00Z",
      "status": "published",
      "correctionOfId": null,
      "answerRate": 0.86,
      "deliveryRate": 0.71,
      "committedCount": 214,
      "deliveredCount": 61,
      "slippedCount": 12,
      "droppedCount": 7,
      "summaryNote": "Two thirds of the quarter's commitments are on schedule; the water programme slipped in three wards.",
      "generatedAt": "2027-01-02T05:00:00Z"
    },
    "wardSnapshotCount": 33,
    "wardPillarSnapshotCount": 231,
    "suppressedCellCount": 4
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2027-01-02T06:00:00Z" }
}
```

## Failure codes

`CONFLICT_ALREADY_DECIDED` with `cause:"CARD_ALREADY_PUBLISHED"` and `meta.existingReportCardId`; the only route is `C-062`. `VALIDATION_FAILED` with `fields` for `quarter` (`REQUIRED`, `PATTERN_MISMATCH`), `cutOffAt` (`REQUIRED`, `PATTERN_MISMATCH`), `summaryNote` (`TOO_LONG` at 2000). `POLICY_VIOLATION` with `cause:"CUT_OFF_AFTER_QUARTER_CLOSE"`. `FORBIDDEN_ROLE`. `SERVICE_DEGRADED`; no partial card is written.
