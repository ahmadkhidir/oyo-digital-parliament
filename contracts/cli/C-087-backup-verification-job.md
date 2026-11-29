---
id: C-087
status: frozen
surface: job
entities: [Commitment]
---

# C-087: Backup verification job

## Synopsis

**Auth:** Worker secret

**Surface:** Scheduled job `backup-verify`, daily at 03:30 Africa/Lagos, with a quarterly restore rehearsal

**Spec anchors:** NFR-010, NFR-011, `architecture.md` Backup & Recovery

**Authority:** Verifies that a backup exists within the fifteen-minute recovery point, that its retention is thirty-five days, and that a restore reconciles commitment counts before and after. Never restores over production.

## Request

```json
{ "job": "backup-verify", "runKey": "backup-verify:2026-11-19", "rehearsal": false, "restoreTarget": "verification-instance" }
```

## Response 200

```json
{
  "job": "backup-verify",
  "runKey": "backup-verify:2026-11-19",
  "outcome": "completed",
  "latestBackupAt": "2026-11-19T03:15:00Z",
  "recoveryPointMinutes": 15,
  "retentionDays": 35,
  "restoreReconciled": true,
  "commitmentCountBefore": 214,
  "commitmentCountAfter": 214,
  "rehearsal": false
}
```

## Failure codes

`SERVICE_DEGRADED` with `cause:"BACKUP_MISSING"` or `cause:"RECONCILIATION_MISMATCH"`; the job raises a SEV-2 alert and reports the differing counts. `CONFLICT_ALREADY_DECIDED` with `cause:"RUN_KEY_ALREADY_COMPLETED"`. `LEGAL_HOLD` when a rehearsal would touch a store under a preservation instruction; the rehearsal is skipped and reported.
