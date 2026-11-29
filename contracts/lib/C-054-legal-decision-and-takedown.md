---
id: C-054
status: frozen
surface: server-action
entities: [LegalReview, Submission, Comment, Decision]
---

# C-054: Legal decision and takedown

## Synopsis

**Auth:** Staff session (legal_reviewer)

**Surface:** Server action `decideLegalReview` on `/admin/legal`

**Spec anchors:** FEAT-014, NFR-043, EVT-044, EVT-045, `screens/18-legal-review.md`, `screens/09-public-ledger.md`

**Authority:** Clears, withholds or takes down a held submission or comment, and records the reason and the public note. A withheld or taken-down submission stays in the ledger with `LegalReview.publicNote`. A comment stays in the moderation log and its author's view. A takedown is never a delete. A restore reverses a withhold or takedown with a recorded reason.

## Request

```json
{
  "legalReviewId": "lrv_01J9Z7J7K9L1M3N5P7Q9R1S3TU",
  "status": "withheld",
  "outcomeReason": "The text names a company and repeats an allegation that cannot be defended on the evidence supplied.",
  "publicNote": "Withheld for legal review: unverified allegation against a named company."
}
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "legalReview": {
      "id": "lrv_01J9Z7J7K9L1M3N5P7Q9R1S3TU",
      "status": "withheld",
      "reviewerId": "stf_01J9Z4E1F3G5H7J9K1L3M5NPQ",
      "outcomeReason": "The text names a company and repeats an allegation that cannot be defended on the evidence supplied.",
      "publicNote": "Withheld for legal review: unverified allegation against a named company.",
      "decidedAt": "2026-11-19T11:00:00Z"
    },
    "submission": { "reference": "ODP-004821", "status": "withheld", "ledgerEligible": true },
    "comment": null,
    "notice": { "queued": true, "channel": "sms" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-19T11:00:00Z" }
}
```

`status:"cleared"` publishes the item and sets `Comment.status:"published"` or `Submission.status:"awaiting_decision"`, with a note that it was reviewed. `status:"takedown"` sets `Comment.status:"removed"` or `Submission.status:"withheld"` and leaves the row in place. Restoring a withheld or taken-down item sets `status:"cleared"` with `meta.restoredFrom` naming the prior status.

## Failure codes

`VALIDATION_FAILED` with `fields` for `status` (`REQUIRED`, `ENUM_MISMATCH`) and `outcomeReason` (`REQUIRED`, `TOO_LONG`) and `publicNote` (`REQUIRED` for `withheld` and `takedown`, `TOO_LONG` at 500). `POLICY_VIOLATION` with `cause:"PUBLIC_NOTE_REPEATS_ALLEGATION"` when the note reproduces the allegation, and `cause:"DIRECTOR_APPROVAL_REQUIRED"` when releasing a hold after a defamation claim. `CONFLICT_ALREADY_DECIDED`. `FORBIDDEN_ROLE`.
