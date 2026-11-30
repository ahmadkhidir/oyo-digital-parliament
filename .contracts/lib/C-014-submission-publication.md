---
id: C-014
status: frozen
surface: server-action
entities: [Submission, SubmissionDraft, Member, Ward]
---

# C-014: Submission publication

## Synopsis

**Auth:** Member session

**Surface:** Server action `publishSubmission` on `/submit`

**Spec anchors:** FEAT-003, FEAT-002, NFR-005, NFR-027, EVT-012, EVT-013, `screens/06-submission-form.md`, `screens/07-submission-detail.md`

**Authority:** Creates the Submission, allocates its public `reference`, starts the twenty-one-day clock at `submittedAt`, and indexes it for search. A submission whose author declared a named person or company is created with `status:"withheld"` and does not publish. A submission outside Oyo State is created with `status:"out_of_area"`.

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
  "similarSubmissionChoice": "continued"
}
```

`similarSubmissionChoice` is `backed` or `continued` when the Similar Submission sheet was shown, and absent otherwise.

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
      "ledgerEligible": true
    }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T09:40:00Z" }
}
```

For a withheld submission the response is `201` with `status:"withheld"`, `ledgerEligible:true`, and `legalReviewId` set. For an out-of-area submission it is `201` with `status:"out_of_area"` and `ledgerEligible:false`.

## Failure codes

`VALIDATION_FAILED` with `fields` naming every missing requirement: `body` (`REQUIRED`, `TOO_SHORT` below 30, `TOO_LONG` above 2000), `pillar` (`REQUIRED`, `ENUM_MISMATCH`), `locationText` (`REQUIRED`, `TOO_LONG`), `locationScope` (`REQUIRED`), `costBand` (`REQUIRED` for a proposal, `ENUM_MISMATCH`), `responsibleAuthority` (`REQUIRED` for a proposal, `TOO_LONG`). `POLICY_VIOLATION` with `cause:"WARD_UNRESOLVED"` is **not** raised: the submission is accepted with `wardStatus:"unresolved"`. `RATE_LIMITED` per account and per ward. `LEGAL_HOLD` is not raised at creation; the submission is created withheld instead. `WRITE_QUEUED` with a durable queue entry when the primary store is unavailable; the original `submittedAt` is supplied by the client as `clientSubmittedAt` and preserved on replay.
