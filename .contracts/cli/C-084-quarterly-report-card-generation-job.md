---
id: C-084
status: frozen
surface: job
entities: [ReportCard, WardReportSnapshot, WardPillarSnapshot, BudgetLineMatch]
---

# C-084: Quarterly report card generation job

## Synopsis

**Auth:** Worker secret

**Surface:** Scheduled job `report-card-generation`, at 05:00 Africa/Lagos on the first day after a quarter closes

**Spec anchors:** FEAT-009, NFR-013, `screens/20-report-card-workbench.md`, `screens/11-quarterly-report-card.md`

**Authority:** Computes the quarter's figures and ward and pillar snapshots and stages them for the workbench. Does not publish: publication is `C-061`. Applies suppression below five in a ward-pillar cell and sets `suppressionApplied`.

## Request

```json
{ "job": "report-card-generation", "runKey": "report-card:2026-Q4", "quarter": "2026-Q4", "cutOffAt": "2026-12-31T23:59:59Z" }
```

## Response 200

```json
{
  "job": "report-card-generation",
  "runKey": "report-card:2026-Q4",
  "outcome": "completed",
  "stagedSnapshots": { "wards": 33, "wardPillars": 231 },
  "suppressedCells": 4,
  "budgetLineCandidates": 118,
  "figures": { "answerRate": 0.86, "deliveryRate": 0.71, "committedCount": 214, "deliveredCount": 61, "slippedCount": 12, "droppedCount": 7 },
  "published": false
}
```

## Failure codes

`CONFLICT_ALREADY_DECIDED` with `cause:"QUARTER_ALREADY_STAGED"`; the run returns the staged result rather than recomputing. `POLICY_VIOLATION` with `cause:"QUARTER_NOT_CLOSED"`. `SERVICE_DEGRADED` with `cause:"REPORTING_SERVICE_UNAVAILABLE"`; the previous card stays readable and the job retries. `VALIDATION_FAILED` for a malformed quarter.
