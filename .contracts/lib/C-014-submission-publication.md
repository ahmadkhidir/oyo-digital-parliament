---
id: C-014
status: frozen-revision-1
surface: server-action
entities: [Submission, SubmissionDraft, Member, Ward, Attachment]
---

# C-014: Submission publication

## Synopsis

**Auth:** Member session

**Surface:** Server action `publishSubmission` on `/submit`

**Spec anchors:** FEAT-003, FEAT-002, FEAT-015, NFR-005, NFR-027, NFR-030, NFR-046, EVT-050, EVT-051, `screens/06-submission-form.md`, `screens/07-submission-detail.md`

**Authority:** Creates the Submission, allocates its public `reference`, starts the twenty-one-day clock at `submittedAt`, and indexes it for search. A submission whose author declared a named person or company is created with `status:"withheld"` and does not publish. A submission outside Oyo State is created with `status:"out_of_area"`.

Every attachment named in the request is checked against the draft before the submission is created. Each must belong to that draft, be `processingState:"processed"`, and carry the description its kind requires: `altText` for an image and `caption` for a video. A submission carrying an attachment still `queued`, `processing` or `pending` its scan is not published unscanned: the action refuses and the draft keeps the attachment and every description already written. A submission carrying an attachment whose `scanState:"held"` is created with `status:"withheld"` and a `legalReviewId`, so the whole submission and every one of its media stay private until the legal reviewer decides. No person reviews an attachment before publication; the machine scan is the only gate.

## Request

```json
{
  "draftId": "sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST",
  "type": "proposal",
  "body": "The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.",
  "pillar": "infrastructure",
  "locationText": "Agbowo market, behind the express",
  "locationScope": "in_state",
  "costBand": "5m_to_20m",
  "responsibleAuthority": "Ibadan North Local Government",
  "containsNamedEntity": false,
  "similarSubmissionChoice": "continued",
  "attachmentIds": [
    "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA",
    "att_01J9ZP2R4S6T8V1W3X5Y7Z9AB"
  ]
}
```

`attachmentIds` is optional and ordered; when the draft holds attachments it is required and must name every one of them. A draft holding an attachment the request omits is refused rather than published without it. `similarSubmissionChoice` is `backed` or `continued` when the Similar Submission sheet was shown, and absent otherwise.

## Response 201

```json
{
  "ok": true,
  "data": {
    "submission": {
      "id": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
      "reference": "ODP-004821",
      "authorId": "mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA",
      "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
      "wardStatus": "resolved",
      "type": "proposal",
      "pillar": "infrastructure",
      "locationScope": "in_state",
      "status": "awaiting_decision",
      "source": "web",
      "submittedAt": "2026-11-18T09:40:00Z",
      "decisionDueAt": "2026-12-09T09:40:00Z",
      "ledgerEligible": true,
      "attachments": [
        { "id": "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA", "kind": "image", "position": 1, "scanState": "clean" },
        { "id": "att_01J9ZP2R4S6T8V1W3X5Y7Z9AB", "kind": "image", "position": 2, "scanState": "clean" }
      ]
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:40:00Z" }
}
```

For a withheld submission the response is `201` with `status:"withheld"`, `ledgerEligible:true`, `legalReviewId` set, and every attachment's `scanState` reported as it stands. For an out-of-area submission it is `201` with `status:"out_of_area"`, `ledgerEligible:false`, and its attachments kept but not published.

## Failure codes

`VALIDATION_FAILED` with `fields` naming every missing requirement: `body` (`REQUIRED`, `TOO_SHORT` below 30, `TOO_LONG` above 2000), `pillar` (`REQUIRED`, `ENUM_MISMATCH`), `locationText` (`REQUIRED`, `TOO_LONG`), `locationScope` (`REQUIRED`), `costBand` (`REQUIRED` for a proposal, `ENUM_MISMATCH`), `responsibleAuthority` (`REQUIRED` for a proposal, `TOO_LONG`), `attachmentIds` (`OUT_OF_BAND` above six, above five images or above one video), and each attachment's missing description as `attachments[n].altText` or `attachments[n].caption` (`REQUIRED`). `POLICY_VIOLATION` with `cause:"ATTACHMENT_NOT_OWNED"` when an attachment belongs to another draft, `cause:"ATTACHMENT_OMITTED"` when the draft holds an attachment the request does not name, `cause:"ATTACHMENT_PROCESSING"` when one is still queued or processing, `cause:"ATTACHMENT_SCAN_PENDING"` when one has not been scanned, and `cause:"ATTACHMENT_PROCESSING_FAILED"` when one failed. `POLICY_VIOLATION` with `cause:"WARD_UNRESOLVED"` is **not** raised: the submission is accepted with `wardStatus:"unresolved"`. `RATE_LIMITED` per account and per ward. `LEGAL_HOLD` is not raised at creation; a named entity or a scan match creates the submission withheld instead. `WRITE_QUEUED` with a durable queue entry when the primary store is unavailable; the original `submittedAt` is supplied by the client as `clientSubmittedAt` and preserved on replay.
