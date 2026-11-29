---
id: C-088
status: frozen
surface: job
entities: [Member, Submission, Comment, Decision, Commitment]
---

# C-088: Handover and archive job

## Synopsis

**Auth:** Worker secret

**Surface:** Single scheduled job `handover-archive`, run once at the fixed transfer date 2027-02-06T00:00:00Z, retried until it succeeds

**Spec anchors:** FEAT-013, FEAT-012, NFR-011, `release.md` Go-Live Checklist

**Authority:** Transfers the register and ledger to the named custodian, or, when no custodian is in place, makes the record a read-only archive. Removes direct identifiers. Excludes the personal data of a member who withheld `record_transfer` consent while keeping their submissions anonymised. On partial failure the record stays read-only at its original address, the failure is published, and the job retries. Never improvises a custodian.

## Request

```json
{ "job": "handover-archive", "runKey": "handover:2027-02-06", "custodianId": "cus_01J9ZP1Q3R5S7T9V1W3X5Y7ZA", "mode": "transfer | archive" }
```

## Response 200

```json
{
  "job": "handover-archive",
  "runKey": "handover:2027-02-06",
  "outcome": "completed",
  "mode": "archive",
  "recordAddress": "https://oyodigitalparliament.ng",
  "readOnly": true,
  "directIdentifiersRemoved": 2004,
  "transferConsentExcluded": 61,
  "submissionsRetained": 5921,
  "decisionsRetained": 4810,
  "commitmentsRetained": 903,
  "publicNoticeId": "ntc_01J9ZP2R4S6T8V1W3X5Y7Z9AB"
}
```

The job writes the handover snapshot to object storage, publishes the public notice naming who holds the record and what they may do with it, and records the outcome for `C-090`. A member whose account was already anonymised keeps their submission under the non-identifying author reference.

## Failure codes

`POLICY_VIOLATION` with `cause:"CUSTODIAN_TERMS_UNPUBLISHED"` or `cause:"NO_CUSTODIAN_AND_NO_ARCHIVE_DECISION"`; the job does not proceed. `CONFLICT_ALREADY_DECIDED` with `cause:"TRANSFER_ALREADY_COMPLETED"`, returning the completed result. `SERVICE_DEGRADED` with `cause:"TRANSFER_PARTIAL_FAILURE"`; the record is left read-only and the run is retried with the same `runKey`. `LEGAL_HOLD` when a preservation instruction covers a data class; the job proceeds with the classes not held and reports the held ones.
