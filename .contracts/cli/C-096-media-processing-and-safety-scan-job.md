---
id: C-096
status: frozen-revision-2
surface: job
entities: [Attachment, Submission]
---

# C-096: Media processing and safety-scan job

## Synopsis

**Auth:** Worker secret

**Surface:** Queue job `media-process`, one item per accepted attachment, consumed continuously; the scheduled reconciliation entry `media-process-sweep` (`*/5 * * * *`, Africa/Lagos) reclaims an item left `processing` for more than thirty minutes

**Spec anchors:** FEAT-015, NFR-016, NFR-017, NFR-030, NFR-046, NFR-047, EVT-049, EVT-050, `architecture.md` Media Service, `features/FEAT-015.md`, `screens/06-submission-form.md`, `screens/14-assisted-intake.md`

**Authority:** Turns one upload accepted by `C-094` into a publishable attachment or a terminal failure, and is the only pre-publication gate on media. `C-094` answers `201` with `processingState:"queued"` and hands the attachment here; this job owns the queue item, every transition the upload's state read reports, and the scan result that decides whether the attachment may publish. It never publishes a submission and never edits the text, description or position of an attachment.

Processing runs before the scan, and both run inside `processing`. The item carries no media bytes: the job reads the upload's staged object through the Attachment's opaque `storageReference` and replaces it with the processed variants, and that reference never appears in a key, a URL, an event or a log. An image is decoded, reduced to a 2048-pixel longest edge, re-encoded and stripped of location, device and capture metadata, with a thumbnail derived from it; the original is never kept. A video is transcoded to 1280 pixels wide with a poster frame; its MP4 container, H.264 video and AAC audio were checked at upload, and the 30-second and 25 MB ceilings are enforced again here before a frame is written. The processed bytes are then submitted for malware and known illegal imagery matching under a bounded timeout. Only a `clean` answer makes the attachment publishable; a timeout, an unreachable scanner or an answer outside the declared classes is `unavailable`, never clean, and never a silent pass. Only after the scan has answered does the job write the terminal `processed` row with the stored `contentType`, `byteSize`, `width`, `height`, `durationSeconds` for a video, the variant references that the state read reports, and the scan result; a scan that cannot complete fails the item from `processing` instead.

The processing lifecycle is `queued -> processing -> processed | failed`. The scan runs only inside `processing`, and `clean` and `held` are the only scan states the job records on a `processed` row: `processed` + `scanState:"pending"` is not a waiting stage the lifecycle uses, and a `processed` row is never moved to `failed`. A scan that cannot complete fails the item from `processing` as `failed` with `failureCode:"SCAN_UNAVAILABLE"`.

| `processingState` | `scanState` | Meaning | Publishable |
|---|---|---|---|
| `queued` | `pending` | Accepted and waiting for a worker; no bytes processed | No |
| `processing` | `pending` | Claimed; the image re-encodes or the video transcodes, and the processed bytes are scanned | No |
| `processed` | `clean` | Terminal success; every variant is stored and matched nothing | Yes |
| `processed` | `held` | Terminal; the scan matched and the whole parent is held from publication | No |
| `failed` | `pending` | Terminal failure after the permitted attempts; `failureCode` states why and no variant is stored | No |

`Attachment.scanState` is the entity enum `pending`, `clean` or `held`, so `unavailable` is a job-stage outcome rather than a stored scan state: a scan that cannot complete is recorded as `processingState:"failed"` with `failureCode:"SCAN_UNAVAILABLE"`, and the entity's `scanState` stays `pending`. `processingState` and `failureCode` are contract fields beside the entity, as `C-094` already reports them. A `failed` row carries no stored media, so the form offers a retry that uploads a fresh copy and discards the row.

A scan match holds the whole parent, not only the matching attachment. The job writes `scanState:"held"` and `submissionHeld:true` for the item, where `submissionHeld` reports the parent hold rather than only this attachment's scan state, and every attachment of that parent remains unpublishable as public: `C-014` and `C-058` refuse a parent whose attachment is still `pending` and create one whose attachment is `held` as `status:"withheld"` with a legal review, so the submission and all of its media stay private until the legal reviewer decides through `C-054`. A clean sibling never releases the hold, and a held or failed attachment never publishes. A clean result only makes the attachment publishable; publication remains the author's action through `C-014` or the organiser's through `C-058`. No person reviews the media before publication.

Every state above is reachable through `C-094`'s state read, which reports `queued`, `processing`, `processed` or `failed`, the entity `scanState` `pending`, `clean` or `held`, and `failureCode` on a failure. `C-023` reads only `processed` with `clean`: it returns attachments only for a visible submission, and a held, failed or still-processing attachment never belongs to a visible submission; a withheld or taken-down submission returns none (`C-054`).

Retry is bounded and produces one result. The idempotency key is `media-process:<attachmentId>` and is stable for the life of the attachment; the run key `media-process:<attachmentId>:<attempt>` claims one attempt in the run ledger, so two workers cannot process the same attempt. A transient storage, transcoder or scanner failure returns the item to `queued` with a new run key and the same idempotency key, at 30 seconds after the first failure and 2 minutes after the second, and clears each variant the failed attempt wrote before the next attempt. A third failure is terminal: the item is `failed`, `failureCode` is one of the four declared tokens, and every variant written by an earlier attempt is deleted so no partial media remains. The `media-process-sweep` entry treats an item claimed for more than thirty minutes as a failed attempt: it records `failureCode:"TRANSCODE_FAILED"` when the last observed stage was processing or `"SCAN_UNAVAILABLE"` when it was the scan, clears any partial variant, and schedules the next attempt under the next run key, or fails the item terminally when the third attempt is the one that stalled. A late result from an abandoned attempt is refused by the run ledger and cannot overwrite a terminal state. A replay of a completed idempotency key under the same run key answers `CONFLICT_ALREADY_DECIDED` with `cause:"RUN_KEY_ALREADY_COMPLETED"` and the result recorded for that key; under a later run key it answers `200` with `replayed:true` and the result recorded for the attachment. Neither performs a second transcode, a second scan, a second state change, a second event or a second audit append.

The actor is the `sys_` system actor with `actorRole:"system"` (`C-090`), and the correlation identifier is the `req_` form from `C-001`. A terminal `processed`/`clean` result appends `media.accepted` against the `att_` Attachment and emits `media_upload_accepted` (EVT-049); that terminal result is the attachment's acceptance after processing, while the upload's `201` is its receipt into the queue rather than a second acceptance. A `processed`/`held` result appends `media.scan_held` against the same Attachment - naming the match class in `reason`, and the parent's public reference when a submission exists or the draft identifier while the attachment is still held by a draft - and emits `media_scan_held` (EVT-050). A terminal failure appends no audit entry and emits no analytics event, because `C-090` and `analytics.md` declare no media-processing-failure action or event; the failure is visible through `C-094`'s state read. A replay appends and emits nothing, because the recorded run already did. Both events travel through `C-089` with only the keys `analytics.md` tabulates: `attachment_kind`, `content_type`, `byte_size_band`, `duration_seconds` (the video's whole seconds, null for an image) and `position` on EVT-049, and `attachment_kind` and `match_class` on EVT-050. `match_class` is `malware` or `known_illegal_imagery`; `byte_size_band` is `under_1mb`, `1mb_to_5mb` or `over_5mb` over the stored bytes.

No media content, filename, storage reference, checksum, alt text, caption, member name, telephone number, ward description or other personal data appears in a key, a URL, an event, an audit reason, a cache key or a log. The run key names the `att_` identifier and the attempt only. A log line carries the job name, the run key, the attachment identifier, the attempt, the state tokens and durations - never the bytes, the filename the browser sent, or what the media shows.

## Scheduler entries

The scheduler table is the only place a run time is defined. This contract declares one scheduled entry beside the queue item it reconciles; the queue item is delivered per message and is not a tick.

| Entry | Cadence | Lock scope | Run ledger | Run key |
|---|---|---|---|---|
| `media-process-sweep` | `*/5 * * * *`, Africa/Lagos | `job:media-process-sweep` | untracked | none |

`media-process-sweep` is untracked by the run ledger because it has no attachment and therefore no key in the `media-process:<attachmentId>:<attempt>` form; a fabricated key would put a scope token where the ledger expects an attachment. Nothing is lost by leaving it untracked: the entry owns no result of its own, appends no audit entry and emits no analytics event, and the attempt it schedules is claimed under the attachment's next run key, so the ledger that decides whether the work happens remains the per-attachment one. A repeated sweep is safe because it selects only attachments still `processing` whose claim is older than thirty minutes and moves each one to its next attempt, or fails it terminally when the third attempt is the one that stalled; an attachment the first sweep already moved is no longer `processing`, and a late result from the attempt the sweep abandoned is refused by the run ledger. Two sweeps never run together: the second finds the `job:media-process-sweep` advisory lock held and exits without work. A sweep that cannot read the store reports `SERVICE_DEGRADED` with `cause:"PRIMARY_STORE_UNAVAILABLE"` and writes nothing, and the next five-minute tick starts again from what the store shows, because there is no run key to replay.

## Guarantees

- A scan match never publishes; a failed or unavailable scan never publishes; a clean sibling never releases a held parent.
- A retried job produces one result: one terminal state per attachment, one `media.accepted` or `media.scan_held` append, and one EVT-049 or EVT-050 emission.
- Nothing publishes unscanned, and an unreachable or timed-out scanner is never treated as clean.
- The original upload is never retained after processing, and a terminal failure retains no stored variant.
- No media content, filename, storage reference, checksum, alt text, caption or personal data appears in a key, URL, event, audit reason, cache key or log.

## Request

```json
{
  "job": "media-process",
  "runKey": "media-process:att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA:1",
  "idempotencyKey": "media-process:att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA",
  "attachmentId": "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA",
  "parent": { "kind": "draft", "id": "sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST" },
  "attempt": 1,
  "dequeuedAt": "2026-11-18T09:35:02Z"
}
```

`parent.kind` is `draft` for every item accepted through `C-094` against a draft created or resumed through `C-095`; `submission` appears only when a replay is delivered after the attachment published, and that replay is answered from the recorded result without touching the submission. `attempt` counts from 1 and never exceeds 3. `runKey` must name the same `attachmentId` it carries, and `idempotencyKey` must name that attachment too; a key that names a different attachment is a different request and is refused rather than replayed. The `Idempotency-Key` header window in `C-001` does not bound this key, because a queue redelivery may arrive after that window; the key lives as long as the Attachment.

## Response 200

A clean terminal result:

```json
{
  "job": "media-process",
  "runKey": "media-process:att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA:1",
  "idempotencyKey": "media-process:att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA",
  "attachmentId": "att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA",
  "outcome": "completed",
  "replayed": false,
  "processingState": "processed",
  "scanState": "clean",
  "failureCode": null,
  "matchClass": null,
  "submissionHeld": false,
  "attemptsUsed": 1,
  "nextAttemptAt": null,
  "variants": ["media", "thumbnail"],
  "eventsEmitted": ["media_upload_accepted"],
  "auditActions": ["media.accepted"],
  "durationMs": 18420
}
```

A scan match holds the whole parent; `variants` are stored privately, `failureCode` is null and `nextAttemptAt` is null:

```json
{
  "job": "media-process",
  "runKey": "media-process:att_01J9ZP2R4S6T8V1W3X5Y7Z9AB:1",
  "idempotencyKey": "media-process:att_01J9ZP2R4S6T8V1W3X5Y7Z9AB",
  "attachmentId": "att_01J9ZP2R4S6T8V1W3X5Y7Z9AB",
  "outcome": "completed",
  "replayed": false,
  "processingState": "processed",
  "scanState": "held",
  "failureCode": null,
  "matchClass": "known_illegal_imagery",
  "submissionHeld": true,
  "attemptsUsed": 1,
  "nextAttemptAt": null,
  "variants": ["media", "thumbnail"],
  "eventsEmitted": ["media_scan_held"],
  "auditActions": ["media.scan_held"],
  "durationMs": 19010
}
```

A transient failure returns the item to `queued`: the response echoes the run key of the attempt that failed, and the next attempt is delivered under the next run key and the same idempotency key.

```json
{
  "job": "media-process",
  "runKey": "media-process:att_01J9ZP2R4S6T8V1W3X5Y7Z9AB:1",
  "idempotencyKey": "media-process:att_01J9ZP2R4S6T8V1W3X5Y7Z9AB",
  "attachmentId": "att_01J9ZP2R4S6T8V1W3X5Y7Z9AB",
  "outcome": "retry_scheduled",
  "replayed": false,
  "processingState": "queued",
  "scanState": "pending",
  "failureCode": null,
  "matchClass": null,
  "submissionHeld": false,
  "attemptsUsed": 1,
  "nextAttemptAt": "2026-11-18T09:35:32Z",
  "variants": [],
  "eventsEmitted": [],
  "auditActions": [],
  "durationMs": 5030
}
```

A terminal failure after the third attempt; no variant is stored and the row is not publishable:

```json
{
  "job": "media-process",
  "runKey": "media-process:att_01J9ZP3S5T7V9W1X3Y5Z7AB2C:3",
  "idempotencyKey": "media-process:att_01J9ZP3S5T7V9W1X3Y5Z7AB2C",
  "attachmentId": "att_01J9ZP3S5T7V9W1X3Y5Z7AB2C",
  "outcome": "failed",
  "replayed": false,
  "processingState": "failed",
  "scanState": "pending",
  "failureCode": "SCAN_UNAVAILABLE",
  "matchClass": null,
  "submissionHeld": false,
  "attemptsUsed": 3,
  "nextAttemptAt": null,
  "variants": [],
  "eventsEmitted": [],
  "auditActions": [],
  "durationMs": 9004
}
```

A replay answers the recorded result with `replayed:true` and empty `eventsEmitted` and `auditActions` when it arrives under a later run key; `outcome`, `processingState`, `scanState`, `failureCode`, `matchClass`, `variants` and `attemptsUsed` are exactly those recorded by the run that completed the key. A replay under the same run key answers `CONFLICT_ALREADY_DECIDED` with the recorded result instead, as the failure codes state.

## Failure codes

`VALIDATION_FAILED` with `fields` for `job` (`ENUM_MISMATCH` outside `media-process`), `runKey` (`REQUIRED`, `PATTERN_MISMATCH` outside `^media-process:att_[0-9A-Z]{4,26}:[1-3]$`), `idempotencyKey` (`REQUIRED`, `PATTERN_MISMATCH` outside `^media-process:att_[0-9A-Z]{4,26}$`, `REUSED_WITH_DIFFERENT_PAYLOAD` when it names another attachment), `attachmentId` (`REQUIRED`, `PATTERN_MISMATCH`), `parent` (`REQUIRED`), `parent.kind` (`ENUM_MISMATCH` outside `draft` and `submission`), `parent.id` (`REQUIRED`, `PATTERN_MISMATCH`), `attempt` (`REQUIRED`, `OUT_OF_BAND` outside 1-3), `dequeuedAt` (`REQUIRED`, `PATTERN_MISMATCH`), and for any key the item does not declare (`UNKNOWN_FIELD`).

`CONFLICT_ALREADY_DECIDED` with `cause:"RUN_KEY_ALREADY_COMPLETED"`, which returns the result recorded for that run key unchanged and does no work. `CONFLICT_ALREADY_DECIDED` with `cause:"RUN_KEY_CLAIMED"` while another worker's live claim holds the same run key: the caller does no work and receives the item's current state, and the sweep reclaims the claim after the thirty-minute window. `NOT_FOUND` with `cause:"ATTACHMENT_REMOVED"` when the attachment no longer exists because its draft was discarded through `C-013`; the item is answered and nothing is written.

`SERVICE_DEGRADED` with `cause:"PRIMARY_STORE_UNAVAILABLE"` when the attachment's state cannot be read or written, or `cause:"RUN_LEDGER_UNAVAILABLE"` when the attempt cannot be claimed; the attempt is not counted, nothing is marked clean, and the sweep re-delivers the item under the same idempotency key. A storage, transcoder or scanner fault that the attempt can observe is not a `SERVICE_DEGRADED` answer: it is a retry (200, `outcome:"retry_scheduled"`) and then, on the third attempt, a terminal 200 with `outcome:"failed"` and a `failureCode` of `TRANSCODE_FAILED`, `SCAN_UNAVAILABLE`, `STORAGE_UNAVAILABLE` or `CORRUPT_MEDIA`. A scanner that does not answer, times out, or returns a verdict outside `clean` and `held` (with a match class of `malware` or `known_illegal_imagery`) is `SCAN_UNAVAILABLE`, never `clean`.
