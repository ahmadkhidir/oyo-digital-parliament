---
id: C-054
status: frozen-revision-1
surface: server-action
entities: [LegalReview, Submission, Comment, Decision, Attachment]
---

# C-054: Legal decision and takedown

## Synopsis

**Auth:** Staff session (legal_reviewer)

**Surface:** Server action `decideLegalReview` on `/admin/legal`

**Spec anchors:** FEAT-014, FEAT-015, NFR-043, EVT-044, EVT-045, EVT-051, EVT-052, EVT-053, `screens/18-legal-review.md`, `screens/09-public-ledger.md`, `screens/07-submission-detail.md`

**Authority:** Clears, withholds or takes down a held submission or comment, and records the reason, the reason category and the public note. A withheld or taken-down submission stays in the ledger with `LegalReview.publicNote`. A comment stays in the moderation log and its author's view. A takedown is never a delete. A restore reverses a withhold or takedown with a recorded reason.

A submission's attachments share its visibility and are decided with it as a whole: a withhold or takedown makes every one of them unreachable at the media route before the decision returns, and a restore makes them reachable again. Where the law requires the media itself removed, the reviewer records that with `deleteMediaUnderLegalDuty`, and the stored media and every derived variant are deleted after the status change; `LegalReview.mediaDeletedAt` records the removal, and the Attachment rows, the submission entry, its ledger marker and the review remain. That deletion is irreversible. No other path deletes media.

The decision emits EVT-051 on a withhold or takedown, EVT-052 on a restore, and EVT-053 when media is deleted under the legal duty. It invalidates the submission's cached page and every cached variant of its media through `C-075` before returning, queues the author notice through `C-076`, and appends the audit entry through `C-090`.

## Request

```json
{
  "legalReviewId": "lrv_01J9Z7J7K9L1M3N5P7Q9R1S3TU",
  "status": "withheld",
  "reasonCategory": "content_standards",
  "outcomeReason": "The text names a company and repeats an allegation that cannot be defended on the evidence supplied.",
  "publicNote": "Withheld for legal review: unverified allegation against a named company.",
  "deleteMediaUnderLegalDuty": false
}
```

`reasonCategory` is one of `named_allegation`, `content_standards`, `illegal_content` or `other`, and is required on every decision. `deleteMediaUnderLegalDuty` is optional and defaults to `false`; it is permitted only with `status:"takedown"`, `reasonCategory:"illegal_content"` and a submission case.

## Response 200

```json
{
  "ok": true,
  "data": {
    "legalReview": {
      "id": "lrv_01J9Z7J7K9L1M3N5P7Q9R1S3TU",
      "status": "withheld",
      "reasonCategory": "content_standards",
      "reviewerId": "stf_01J9Z4E1F3G5H7J9K1L3M5NPQ",
      "outcomeReason": "The text names a company and repeats an allegation that cannot be defended on the evidence supplied.",
      "publicNote": "Withheld for legal review: unverified allegation against a named company.",
      "mediaDeletedAt": null,
      "decidedAt": "2026-11-19T11:00:00Z"
    },
    "submission": { "reference": "ODP-004821", "status": "withheld", "ledgerEligible": true },
    "comment": null,
    "media": { "visibility": "private", "attachmentCount": 2, "deletedCount": 0 },
    "notice": { "queued": true, "channel": "sms" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-19T11:00:00Z" }
}
```

`status:"cleared"` publishes the item and sets `Comment.status:"published"` or `Submission.status:"awaiting_decision"`, with a note that it was reviewed; a restored submission's attachments return to public view with it and `media.visibility` is `public`. `status:"takedown"` sets `Comment.status:"removed"` or `Submission.status:"withheld"` and leaves the row in place; every attachment leaves public view with it and `media.visibility` is `private`. Restoring a withheld or taken-down item sets `status:"cleared"` with `meta.restoredFrom` naming the prior status. When `deleteMediaUnderLegalDuty` is `true`, `media.visibility` is `deleted`, `media.deletedCount` reports how many attachments lost their stored media, and `legalReview.mediaDeletedAt` carries the time; the delivery route then answers `NOT_FOUND` for those attachments to every caller.

## Failure codes

`VALIDATION_FAILED` with `fields` for `status` (`REQUIRED`, `ENUM_MISMATCH`), `reasonCategory` (`REQUIRED`, `ENUM_MISMATCH`), `outcomeReason` (`REQUIRED`, `TOO_LONG`) and `publicNote` (`REQUIRED` for `withheld` and `takedown`, `TOO_LONG` at 500), and for `deleteMediaUnderLegalDuty` (`ENUM_MISMATCH` when it is not a boolean). `POLICY_VIOLATION` with `cause:"PUBLIC_NOTE_REPEATS_ALLEGATION"` when the note reproduces the allegation, `cause:"DIRECTOR_APPROVAL_REQUIRED"` when releasing a hold after a defamation claim, `cause:"MEDIA_DELETION_NOT_PERMITTED"` when the deletion flag is set without a takedown, `reasonCategory:"illegal_content"` and a submission case, and `cause:"COMMENT_HAS_NO_MEDIA"` when a comment case sets the flag. `CONFLICT_ALREADY_DECIDED`. `FORBIDDEN_ROLE`. `SERVICE_DEGRADED` with `cause:"MEDIA_DELETION_FAILED"` when the stored media could not be deleted, or `cause:"MEDIA_INVALIDATION_FAILED"` when the read cache could not confirm the media is unreachable; in both cases the decision does not return success, because a recorded deletion or takedown that did not take effect is a false record.
