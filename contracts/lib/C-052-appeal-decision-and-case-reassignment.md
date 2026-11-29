---
id: C-052
status: frozen
surface: server-action
entities: [Appeal, ModerationAction, Comment]
---

# C-052: Appeal decision and case reassignment

## Synopsis

**Auth:** Staff session (external_reviewer)

**Surface:** Server action `decideAppeal` on `/admin/moderation`

**Spec anchors:** FEAT-011, EVT-023, EVT-024, `screens/17-moderation-log.md`

**Authority:** Upholds or reverses a removal, or reassigns the case. A reversal restores the comment with a note that it was removed and restored, and closes the appeal. A campaign role cannot overturn a reviewer's reversal. A removal with no cited rule is invalid and is restored automatically.

## Request

```json
{
  "appealId": "apl_01J9Z7H5J7K9L1M3N5P7Q9R1ST",
  "status": "reversed",
  "outcomeReason": "The comment criticises a procurement decision and names no person; R-02 does not apply.",
  "assignedReviewerId": null
}
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "appeal": { "id": "apl_01J9Z7H5J7K9L1M3N5P7Q9R1ST", "status": "reversed", "reviewerId": "stf_01J9Z4C8D1E2F3G4H5J6K7M8NP", "outcomeReason": "The comment criticises a procurement decision and names no person; R-02 does not apply.", "decidedAt": "2026-11-19T10:00:00Z" },
    "moderationAction": { "id": "mda_01J9ZH1N3P5Q7R9S1T3U5V7WXY", "reviewStatus": "reversed", "reviewedAt": "2026-11-19T10:00:00Z" },
    "comment": { "id": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS", "status": "restored", "restorationNote": "Removed and restored." }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-19T10:00:00Z" }
}
```

`status:"reassigned"` requires `assignedReviewerId` and leaves the case open in the second reviewer's queue. `status:"upheld"` leaves the comment `removed`.

## Failure codes

`VALIDATION_FAILED` with `fields` for `status` (`REQUIRED`, `ENUM_MISMATCH`) and `outcomeReason` (`REQUIRED` for `upheld` and `reversed`, `TOO_LONG`) and `assignedReviewerId` (`REQUIRED` for `reassigned`). `POLICY_VIOLATION` with `cause:"REVIEWER_CONFLICT"`; a reviewer who is the subject of the comment cannot decide it. `CONFLICT_ALREADY_DECIDED`. `FORBIDDEN_ROLE` for every role except `external_reviewer`.
