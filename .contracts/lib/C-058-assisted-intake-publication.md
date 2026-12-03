---
id: C-058
status: frozen-revision-5
surface: server-action
entities: [Submission, SubmissionDraft, Member, Consent, Ward, Attachment]
---

# C-058: Assisted intake publication

## Synopsis

**Auth:** Staff session (ward_organiser)

**Surface:** Server action `recordAssistedIntake` on `/admin/intake`

**Spec anchors:** FEAT-004, FEAT-001, FEAT-003, FEAT-015, EVT-018, EVT-019, `screens/14-assisted-intake.md`

**Authority:** Records the resident's consent, creates an organiser-attested Member when no account exists or attaches to the one that does, and publishes the Submission with `recorderId` set. A Member is created only at publication, through this action or its replay through `C-059`: the reservation through `C-095` links an existing account or leaves the draft member-less and never creates one. A member is created only when a valid telephone number, a real in-band `resident.declaredAge` (integer 18-35, required to create a member) and separate consent are recorded, and the publication happens only when number + in-band age + separate consent are recorded; no age is ever inferred, estimated, defaulted or invented, no member record carries a fabricated age, and no member is created when a real in-band age cannot be captured. Beyond forty submissions for one ward in one day, the submission is held as a SubmissionDraft with `status:"held_for_review"` and no public reference is issued. Never creates a second account for a number that already belongs to one.

A capture the resident hands over is uploaded through `C-094` before the submission is recorded and named here by `attachmentIds`, so it publishes with the submission. `draftId` names the organiser's own intake draft, created or resumed through `C-095`, that holds those captures. When that draft already carries the resident's linked Member, the action attaches to it and never creates a second account. A `draftId` naming a member-less draft (no `authorId`, `C-095`) publishes only when `resident` supplies a valid telephone number + in-band age + separate consent recorded here; the member is created and linked then publication proceeds, and a member-less draft never publishes while no member can be created. Each attachment named must belong to that draft, be processed, and carry the description its kind requires, `altText` for an image and `caption` for a video, written from what the resident said. A submission carrying an attachment still queued, processing or awaiting its scan is not published unscanned: the action refuses, and the draft keeps the capture and every description already written, so the organiser retries rather than recording the resident again. An attachment whose `scanState:"held"` is published with the submission created `status:"withheld"` and a `legalReviewId`, so the whole submission and every one of its media stay private until the legal reviewer decides. No person reviews a capture before publication; the machine scan is the only gate.

## Request

```json
{
  "clientRecordId": "intake-2026-11-19-0042",
  "draftId": "sdr_01J9ZJ5P7Q9R1S3T5V7W9XY",
  "resident": {
    "fullName": "Rukayat Bello",
    "telephoneNumber": "+2348051234567",
    "displayName": "Rukayat B.",
    "declaredAge": 28,
    "locale": "yo-NG",
    "memberId": null
  },
  "consent": { "purpose": "assisted_recording", "granted": true, "recordedAt": "2026-11-19T12:00:00Z" },
  "submission": {
    "type": "issue",
    "body": "The drain behind the school floods every rainy season and the classrooms take water.",
    "pillar": "infrastructure",
    "locationText": "Behind Anglican Primary School, Agbowo",
    "locationScope": "in_state",
    "costBand": null,
    "responsibleAuthority": null,
    "containsNamedEntity": false,
    "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
    "submittedAt": "2026-11-19T11:58:00Z"
  },
  "attachmentIds": [
    "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA"
  ]
}
```

`draftId` and `attachmentIds` are absent when the resident brought no capture. When a draft is named, `attachmentIds` is required and must name every attachment it holds; a draft holding one the request omits is refused rather than published without it.

## Response 201

```json
{
  "ok": true,
  "data": {
    "submission": {
      "id": "sub_01J9ZJ2L4M6N8P1Q3R5S7T9UVW",
      "reference": "ODP-004902",
      "authorId": "mbr_01J9ZJ3M5N7P9Q1R3S5T7V9WXY",
      "recorderId": "stf_01J9Z4F2G4H6J8K1L3M5N7P9QR",
      "wardId": "wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM",
      "status": "awaiting_decision",
      "source": "assisted_intake",
      "submittedAt": "2026-11-19T11:58:00Z",
      "attachments": [
        { "id": "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA", "kind": "image", "position": 1, "scanState": "clean" }
      ]
    },
    "account": { "created": true, "verificationMethod": "organiser_attestation" },
    "consent": { "id": "cns_01J9ZJ4N6P8Q1R3S5T7V9WXY", "purpose": "assisted_recording", "granted": true },
    "referenceSlip": { "reference": "ODP-004902", "wardName": "Ward IV, Agbowo", "recordedAt": "2026-11-19T12:00:00Z" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-19T12:00:00Z" }
}
```

A scan-held capture answers `201` with the submission `status:"withheld"`, `legalReviewId` set and every attachment's `scanState` as it stands, so the whole submission and its media stay private and the reference slip is still handed to the resident. Every attachment publishes with the submission, in `position` order, and the slip is what the resident quotes.

## Response 202 (allowance exceeded)

```json
{
  "ok": true,
  "data": {
    "held": true,
    "submissionDraft": { "id": "sdr_01J9ZJ5P7Q9R1S3T5V7W9XY", "status": "held_for_review", "heldReason": "Daily recording allowance of 40 submissions for this ward exceeded.", "expiresAt": "2026-12-19T12:00:00Z", "attachmentIds": ["att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA"] },
    "referenceIssued": false
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-19T12:00:00Z" }
}
```

A held draft keeps its captures with it, so nothing the resident brought is lost while the allowance is reviewed.

## Failure codes

`POLICY_VIOLATION` with `cause:"CONSENT_NOT_RECORDED"`, `cause:"WARD_NOT_AUTHORISED"` (the correct organiser's ward is named in `meta.authorisedWardIds`), `cause:"TELEPHONE_NUMBER_REQUIRED"` (the call keeps an unpublished draft instead), `cause:"ATTACHMENT_NOT_OWNED"` when an attachment belongs to another draft, `cause:"ATTACHMENT_OMITTED"` when the draft holds one the request does not name, `cause:"ATTACHMENT_PROCESSING"` when one is still queued or processing, `cause:"ATTACHMENT_SCAN_PENDING"` when one has not been scanned, or `cause:"ATTACHMENT_PROCESSING_FAILED"` when one failed. `VALIDATION_FAILED` with `fields` for every submission requirement as in `C-014`, plus `resident.fullName`, `resident.telephoneNumber`, `resident.displayName`, `resident.declaredAge` (`REQUIRED`, `OUT_OF_BAND` for outside 18–35; integer 18-35, the real age the resident declared, never inferred, estimated, defaulted or invented), and `attachmentIds` (`OUT_OF_BAND` above six, above five images or above one video) and each missing description as `attachments[n].altText` or `attachments[n].caption` (`REQUIRED`). `NOT_FOUND` when `resident.memberId` or `draftId` does not exist. `WRITE_QUEUED`, or `SERVICE_DEGRADED` with `cause:"PRIMARY_WRITE_UNAVAILABLE"`, when the primary store cannot take the write (`C-001`): nothing is recorded at this moment and no durable server-side queue is required; the intake stays queued on the device and is replayed once through `C-059` with the same `clientRecordId`, idempotently and original `submittedAt` preserved, creating at most one submission, with a stated degraded outcome; nothing the resident brought is discarded.
