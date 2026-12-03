---
id: C-001
status: frozen-revision-3
surface: cross-cutting
entities: []
---

# C-001: Shared request, response and failure conventions

## Synopsis

**Auth:** Public

**Surface:** Applies to every entry in this document

**Spec anchors:** NFR-020, NFR-025, NFR-026, NFR-027, NFR-028, NFR-040, `architecture.md` Cross-Cutting Concerns

**Authority:** Binds every caller; the conventions themselves are public. The `Auth` column of each later entry narrows who may call it. An entry may narrow these rules; none may contradict them.

## Request

```json
{
  "headers": {
    "Idempotency-Key": "UUIDv4, required on every state-changing call",
    "X-Correlation-Id": "optional; when supplied it must match ^req_[0-9A-Z]{4,32}$ and is echoed unchanged; generated in that form when absent",
    "Origin": "required on browser writes; cross-origin values are refused",
    "Cookie": "odp_session=opaque on member surfaces; odp_staff_session=opaque on staff surfaces; both HttpOnly; SameSite=Lax; Secure"
  },
  "transport": {
    "reads": "GET with query parameters",
    "writes": "server action payload or JSON body, UTF-8",
    "internal": "JSON over the module boundary with a service credential"
  },
  "conventions": {
    "timestamps": "RFC 3339, UTC, second precision, suffix Z; e.g. 2026-11-18T09:14:00Z",
    "calendar dates": "YYYY-MM-DD interpreted in Africa/Lagos (UTC+01:00)",
    "identifiers": "opaque, pattern ^[a-z]{3}_[0-9A-Z]{4,26}$, e.g. sub_01J9Z6K4Q3W8R2T5Y7B1C0D9EF; three lower-case prefix letters naming the entity type or identifier kind, an underscore, then an upper-case alphanumeric body; the prefix is chosen from the record under Identifier prefixes below",
    "correlation identifier": "pattern ^req_[0-9A-Z]{4,32}$; names a request rather than a record, so its body may run six characters longer than a record body",
    "public reference": "pattern ^ODP-[0-9]{6}$",
    "money": "integer naira, no decimals, field names ending in Amount",
    "locale": "en-NG or yo-NG, read from Member.locale; Accept-Language never overrides it",
    "pagination": "cursor; limit default 20, maximum 50; order is (sortKey, id)",
    "idempotency window": "24 hours for Idempotency-Key; permanent for clientRecordId on assisted intake",
    "personal data": "telephoneNumber, fullName, declaredAge, memberId never appear on a public response or in analytics"
  }
}
```

## Identifier form

The prefix names the entity type or identifier kind (`sub_`, `mbr_`, `stf_`, `cmt_`, `com_`, `rcd_`, `evt_` and so on); the body is upper-case alphanumeric and the prefix is the only lower-case part, so the two halves never blur into one another. The value is opaque to every caller and is never parsed for meaning. The body range is four to twenty-six characters rather than a fixed twenty-six, because stored and already-issued identifiers may be shorter and several contain an `L` that the Crockford alphabet excludes; a fixed-length Crockford pattern would refuse values the contract itself prints, which is the worse error. A newly minted record identifier uses the twenty-six-character form shown above. The correlation identifier is the one exception: it names a request rather than a record, so a supplied `X-Correlation-Id` may carry a body of up to 32 characters, and a value outside `^req_[0-9A-Z]{4,32}$` is refused rather than echoed.

## Identifier prefixes

This table is the complete record. Every kind that carries an identifier appears once with one three-letter prefix, no prefix names two kinds, and no identifier this document prints uses a prefix outside it. A new kind adds a row before anything is minted; a prefix, once recorded, is never reassigned. The pairs that could otherwise be mistaken for one another are deliberately distinct: `cmt_` is the Comment and `com_` the Commitment; `rsv_` is the Reservation and `rvd_` the ResidenceReview; `wdr_` is the WardDescriptionReview and `wrd_` the Ward.

| Prefix | Kind | Prefix | Kind | Prefix | Kind |
|---|---|---|---|---|---|
| `wrd` | Ward | `mbr` | Member | `prg` | PendingRegistration |
| `sic` | SignInChallenge | `rvd` | ResidenceReview | `cns` | Consent |
| `stf` | StaffUser | `wdr` | WardDescriptionReview | `sub` | Submission |
| `sdr` | SubmissionDraft | `bkg` | Backing | `cmt` | Comment |
| `rul` | Rule | `mda` | ModerationAction | `apl` | Appeal |
| `lrv` | LegalReview | `dec` | Decision | `ddr` | DecisionDraft |
| `com` | Commitment | `csc` | CommitmentStatusChange | `dev` | DeliveryEvidence |
| `blm` | BudgetLineMatch | `ses` | Session | `rsv` | Reservation |
| `sqt` | SessionQuestion | `rcd` | ReportCard | `wrs` | WardReportSnapshot |
| `wps` | WardPillarSnapshot | `drq` | DataRequest | `aud` | AuditEvent |
| `evt` | Analytics event | `mev` | ModelEvaluation | `ntf` | Notification |
| `ntc` | PublicNotice | `cus` | Custodian | `usr` | Analytics user |
| `tok` | Pseudonym token | `qwr` | Queued write | `cur` | Pagination cursor |
| `req` | Request correlation identifier | `scd` | StaffCredential | `sys` | System actor |
| `att` | Attachment | | | | |

`att_` names an Attachment, whether it is held with an unpublished draft or published with its submission. `evt_` names an emitted analytics event (`C-089`), `qwr_` a queued-write identifier (`C-001`; a queued write may be held on the caller's device, no durable server-side queue is required at launch, see the narrowed queued-write rule under `WRITE_QUEUED`), `cur_` a page cursor, `req_` a request correlation identifier, and `sys_` the system actor a scheduled job acts as and the opaque subject a system event is filed under (`C-089`, `C-090`), so those five are identifier kinds rather than stored record entities; every other row names a record. A cursor, a queued-write identifier and an event identifier carry bodies of the same form as a record identifier and are equally opaque. A `sys_` identifier names no person, and no member or staff identifier may use that prefix.

## Response 200 (read envelope)

```json
{
  "data": {},
  "meta": {
    "correlationId": "req_01J9Z6M2V4",
    "asAt": "2026-11-18T09:14:00Z",
    "degraded": false,
    "idempotentReplay": false,
    "locale": "en-NG"
  },
  "page": { "nextCursor": null, "hasMore": false }
}
```

`meta.asAt` is the time the figures were computed, not the time of the request. `meta.degraded` is `true` when a cached or fallback path answered, and the response then also carries `meta.degradedReason` (`READ_CACHE`, `SEARCH_UNAVAILABLE`, `CAPABILITY_FALLBACK`, `REPORT_STALE`).

## Response 200 (action envelope)

```json
{
  "ok": true,
  "data": {},
  "meta": {
    "correlationId": "req_01J9Z6M2V4",
    "asAt": "2026-11-18T09:14:00Z",
    "rateLimit": { "limit": 120, "remaining": 119, "resetAt": "2026-11-18T09:15:00Z" }
  }
}
```

A server action has no response-header channel, so an action that returns an answer carries the rate-limit triple in `meta.rateLimit` instead of the three headers. An action that answers by redirect has no body and therefore no envelope, and it carries no rate-limit values. `limit` and `remaining` are counts for the caller's bucket, and `resetAt` is the RFC 3339 instant the window resets, matching the `RateLimit-Reset` header on an HTTP answer.

## Response 202 (queued write)

```json
{
  "ok": true,
  "data": {
    "queuedWriteId": "qwr_01J9Z6N8B1",
    "acceptedAt": "2026-11-18T09:14:00Z",
    "replayBy": "2026-11-19T09:14:00Z"
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "degraded": true, "degradedReason": "PRIMARY_WRITE_UNAVAILABLE" }
}
```

**Narrowed queued write.** `WRITE_QUEUED` records nothing at this moment; **no durable server-side queue is required at launch**. The queued-write requirement is satisfied by the caller's on-device queue with replay-once, idempotency and a stated degraded outcome: the write stays queued on the caller's device — for assisted intake, on the intake device against its intake draft (`C-058`, `C-059`, `C-095`) — and the caller replays it once. `data.queuedWriteId`, `data.acceptedAt`, `data.replayBy`, any `qwr_` identifier and a `durable` server-side queue flag are optional receipts of an implementation that keeps a durable server-side queue; none is required. Replay is idempotent: the same `Idempotency-Key`, permanently idempotent `clientRecordId` on assisted intake, and original timestamps are sent again, so a replay creates at most one record and a duplicate is reported, never created twice. The submitted text is never discarded. The stated degraded outcome is `meta.degraded:true` with `meta.degradedReason:"PRIMARY_WRITE_UNAVAILABLE"`; where no answer can be given at all, `SERVICE_DEGRADED` `cause:"PRIMARY_WRITE_UNAVAILABLE"` states the same degraded outcome and the same replay-once rule.

## Response 4xx/5xx (error envelope)

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "cause": "PROPOSAL_COST_BAND_MISSING",
    "message": "A proposal needs a cost band before it can be published.",
    "fields": { "costBand": "REQUIRED", "responsibleAuthority": "REQUIRED" },
    "correlationId": "req_01J9Z6M2V4",
    "retryAfterSeconds": 30,
    "meta": { "recoveryPath": "/sign-in", "existingDecisionId": null }
  }
}
```

`code` is one of the frozen taxonomy values below. `cause` is a stable upper-snake token naming the specific reason, so one code can carry several distinct causes without renaming the taxonomy. `fields` is present whenever validation is involved and maps a field path to a reason token (`REQUIRED`, `PATTERN_MISMATCH`, `OUT_OF_BAND`, `TOO_SHORT`, `TOO_LONG`, `ENUM_MISMATCH`, `IMMUTABLE`, `ALREADY_SET`, `UNKNOWN_FIELD`, `REUSED_WITH_DIFFERENT_PAYLOAD`). The last token is the one a reason may attach to a request header: an `Idempotency-Key` already used for a different payload names a different request, so the answer refuses it rather than replaying the earlier one. A refusal that counts attempts also carries `attemptsRemaining` beside `retryAfterSeconds` (`C-003`, `C-006`): the number of further wrong codes the caller may submit before the cooldown, `0` on the answer that reaches it, and absent where no attempt counter applies.

`error.meta` may carry optional `meta.authorisedWardIds` on an **authorisation refusal for a ward**, in particular `POLICY_VIOLATION` with `cause:"WARD_NOT_AUTHORISED"` (`C-058`, `C-059`, `C-095`), and is absent on every other answer. Shape: an array of opaque ward identifiers, each `wrd_` followed by a four-to-twenty-six-character upper-case alphanumeric body (`^wrd_[0-9A-Z]{4,26}$`, `Ward.id`), naming exactly the wards the caller is authorised to act on — `StaffUser.authorisedWardIds` for a ward organiser (`C-068`) — so the caller can re-target to a ward it holds; `[]` when the caller holds no ward. Opaque identifiers only: no ward name, no personal data, nothing beyond what `schema.md` already exposes to that caller; `meta.authorisedWardIds` is transport metadata on the failure envelope, not an entity property.

| Code | HTTP | Action result | Meaning |
|---|---|---|---|
| `VALIDATION_FAILED` | 400 | `ok:false` | Body, field or query failed a stated rule; `fields` is populated |
| `UNAUTHENTICATED` | 401 | `ok:false` | No session, expired session, or a second factor that lapsed |
| `FORBIDDEN_ROLE` | 403 | `ok:false` | The session's role does not hold the permission this entry requires |
| `NOT_FOUND` | 404 | `ok:false` | The addressed entity does not exist for this caller |
| `CONFLICT_ALREADY_DECIDED` | 409 | `ok:false` | A live decision, a published record, or an already-resolved case blocks the write |
| `CONFLICT_RESERVED` | 409 | `ok:false` | Another staff member holds the reservation; the holder and expiry are returned |
| `CONFLICT_DUPLICATE_BACKING` | 409 | `ok:false` | This member already holds an active backing for this submission |
| `POLICY_VIOLATION` | 422 | `ok:false` | The write is refused by product policy: consent absent, ward unresolved, thread locked, approval required |
| `RATE_LIMITED` | 429 | `ok:false` | Per-account, per-ward or per-number cap reached; `retryAfterSeconds` is always present |
| `LEGAL_HOLD` | 423 | `ok:false` | A legal hold blocks the requested change; the review date is returned |
| `CAPABILITY_UNAVAILABLE` | 503 | `ok:false` | A model capability is switched off or the gateway refused; the caller uses its deterministic path |
| `WRITE_QUEUED` | 202 | `ok:true` | The primary store cannot take the write; the write is not recorded now and no durable server-side queue is required. The queued-write requirement is satisfied by the caller's on-device queue with replay-once, idempotency and a stated degraded outcome: the write stays queued on the caller's device and is replayed once with the same `Idempotency-Key`, permanently idempotent `clientRecordId` on assisted intake, and original timestamps, creating at most one record; the submitted text is never discarded; stated degraded outcome `meta.degraded:true`, `meta.degradedReason:"PRIMARY_WRITE_UNAVAILABLE"`, or `SERVICE_DEGRADED` `cause:"PRIMARY_WRITE_UNAVAILABLE"` where no answer can be given at all; server `queuedWriteId`, `acceptedAt`, `replayBy`, `qwr_` and `durable` are optional receipts, never required; see `Response 202 (queued write)` |
| `SERVICE_DEGRADED` | 503 | `ok:false` | A dependency is down and the call cannot be answered at all; a read that can still be served from cache returns `200` with `meta.degraded:true` instead of this error |

## Rate-limit signalling

every HTTP response carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (epoch seconds), and every server action that returns an answer carries the same triple as `meta.rateLimit` in its action envelope; an action that answers by redirect carries none, because it has no body. A limiter-free read still reports its bucket's cap and remaining value. A refusal carries `RATE_LIMITED` with `retryAfterSeconds`. Caps are per account and per ward as required by `NFR-027`; the numeric caps are operator configuration, except the values the specification fixes: forty assisted submissions per ward per day, three wrong code attempts before a cooldown, and the backing-concentration rule in `C-085`.

## Audit correlation

every state change appends exactly one AuditEvent (`C-090`) before the response returns, recorded with the same `correlationId`. `correlationId` is a transport property, not an `AuditEvent` property: `schema.md` gives the entity no such field, so the append carries the correlation beside the record and the log indexes it there. The stored entity keeps exactly the fields `schema.md` declares, and no read invents the field back onto it. A queued write appends its AuditEvent at replay, with the original `Idempotency-Key` retained on the record; a `WRITE_QUEUED` answer itself appends nothing.

## Locale

a member's `locale` is authoritative for every rendered and generated string. An anonymous visitor's choice is held in the session and applied to the PendingRegistration at `C-002`.

## Failure codes

`VALIDATION_FAILED` for a missing `Idempotency-Key` on a state-changing call (`fields: {"Idempotency-Key": "REQUIRED"}`), for a reused key with a different payload (`fields: {"Idempotency-Key": "REUSED_WITH_DIFFERENT_PAYLOAD"}`), and for a supplied `X-Correlation-Id` outside the correlation form (`fields: {"X-Correlation-Id": "PATTERN_MISMATCH"}`), which is refused rather than echoed.
