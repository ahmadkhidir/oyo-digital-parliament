---
id: C-022
status: frozen-revision-1
surface: server-action
entities: [LegalReview, Comment, Submission, Member, Attachment]
---

# C-022: Content report submission

## Synopsis

**Auth:** Member session

**Surface:** Server action `reportContent` on `/s/{reference}`

**Spec anchors:** FEAT-014, FEAT-015, NFR-043, EVT-043, `screens/07-submission-detail.md`, `screens/18-legal-review.md`, `operations.md` Moderation & Abuse

**Authority:** Raises a LegalReview in `open`. A report never changes the submission's or comment's status, visibility or count on its own; only `C-054` decides. A report may be raised about a submission, about one or more of its media, or about a comment; a report about media opens the same submission-level case, because media leaves and returns with its submission. The case names the reported media by identifier and never carries the media itself: no description, path, storage reference or bytes travel on the report.

## Request

```json
{
  "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
  "commentId": null,
  "attachmentIds": [
    "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA"
  ],
  "reason": "This names a company and accuses it of fraud."
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "legalReview": {
      "id": "lrv_01J9Z7J7K9L1M3N5P7Q9R1S3TU",
      "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
      "commentId": null,
      "requestedById": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "reason": "This names a company and accuses it of fraud.",
      "reportedAttachmentIds": [
        "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA"
      ],
      "status": "open",
      "requestedAt": "2026-11-18T10:40:00Z"
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T10:40:00Z" }
}
```

Exactly one of `submissionId` or `commentId` is set. A duplicate report from the same member for the same item returns the existing open case with `201` and `meta.idempotentReplay:true`.

`attachmentIds` is optional and ordered, and names the media the report is about. Each identifier must be one of the attachments the named submission carries; a report about the submission's own text omits it, and it is refused alongside `commentId`, because a comment carries no media. The case is raised at submission level and names the reported media rather than carrying them: `reportedAttachmentIds` is a contract field holding the identifiers in the order the report gave them, `[]` when the report was about the text alone, and it never holds a description, a path or the media itself.

## Failure codes

`VALIDATION_FAILED` with `fields:{"reason":["REQUIRED","TOO_LONG"],"submissionId":"EXACTLY_ONE_OF","commentId":"EXACTLY_ONE_OF","attachmentIds":["OUT_OF_BAND","PATTERN_MISMATCH"]}`, where `OUT_OF_BAND` is more than six identifiers and `PATTERN_MISMATCH` is one outside the `att_` form. `POLICY_VIOLATION` with `cause:"ATTACHMENT_NOT_ON_SUBMISSION"` when an identifier does not belong to the named submission, including one still held with a draft. `NOT_FOUND`. `RATE_LIMITED`. `LEGAL_HOLD` when a case is already open for the item (`cause:"CASE_ALREADY_OPEN"`, `meta.existingLegalReviewId` returned).
