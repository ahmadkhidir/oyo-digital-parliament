---
id: C-015
status: frozen
surface: server-action
entities: [Submission, Member]
---

# C-015: Submission withdrawal

## Synopsis

**Auth:** Member session

**Surface:** Server action `withdrawSubmission` on `/s/{reference}`

**Spec anchors:** FEAT-007, FEAT-008, FEAT-005, `screens/07-submission-detail.md`, `screens/09-public-ledger.md`

**Authority:** Sets `Submission.status` to `withdrawn` and `withdrawnAt`. Backings remain recorded and are shown as withdrawn. A commitment created by a decision stays in the register with `withdrawnByAuthor:true`. The ledger entry stays.

## Request

```json
{ "reference": "ODP-004821", "reason": null }
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "submission": { "reference": "ODP-004821", "status": "withdrawn", "withdrawnAt": "2026-11-20T11:02:00Z" },
    "backingsRetained": 37,
    "commitment": { "id": "com_01J9ZA1B3C5D7E9F1G3H5J7KMP", "withdrawnByAuthor": true, "authorWithdrawnAt": "2026-11-20T11:02:00Z" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-20T11:02:00Z" }
}
```

## Failure codes

`FORBIDDEN_ROLE` when the caller is not `authorId`. `CONFLICT_ALREADY_DECIDED` with `cause:"ALREADY_WITHDRAWN"`. `LEGAL_HOLD` when the submission is under an open LegalReview with `status:"open"`; withdrawal is refused while the case is undecided, and `meta.reviewDate` is returned. `NOT_FOUND`.
