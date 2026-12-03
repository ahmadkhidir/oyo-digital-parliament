---
id: C-069
status: frozen-revision-2
surface: server-action
entities: [FeatureFlag, ModelEvaluation, StaffUser]
---

# C-069: Feature flag administration

## Synopsis

**Auth:** Staff session (operator)

**Surface:** Server action `setFeatureFlag` on `/admin`

**Spec anchors:** FEAT-002, FEAT-003, FEAT-009, FEAT-011, `release.md` Rollout Phases & Feature Flags, `operations.md` Model quality incidents

**Authority:** Enables or disables one named flag. A model flag may be enabled only when a passing ModelEvaluation exists for the pinned version against the threshold for that capability. Disabling is always permitted and is the first response to a quality regression. Every change is audited.

## Request

```json
{ "flag": "similar_submission_suggestions", "enabled": true, "modelEvaluationId": "mev_01J9ZM1N3P5Q7R9S1T3V5W7XYZ" }
```

## Response 200

```json
{
  "ok": true,
  "data": {
    "flag": "similar_submission_suggestions",
    "enabled": true,
    "capability": "similar_submission",
    "modelVersion": "odp-sim-2026-08-1",
    "fallback": "exact string matching; submissions publish with no suggestion",
    "modelEvaluation": { "id": "mev_01J9ZM1N3P5Q7R9S1T3V5W7XYZ", "metric": "precision_at_1", "threshold": 0.85, "result": 0.88, "passed": true, "runAt": "2026-06-30T09:00:00Z" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-22T12:00:00Z" }
}
```

The eight flags are `ward_candidate_suggestions`, `similar_submission_suggestions`, `moderation_routing`, `assisted_intake`, `evidence_attachments`, `budget_line_extraction`, `report_card_workbench` and `session_reservations`. `evidence_attachments` is Off at launch like every other flag: while it is off the record accepts no attachments and no unscanned media publishes, and existing media stays with its submission. A change to it is audited as `flag.changed`, as every flag change is.

## Entities and storage

The request's `flag` is `FeatureFlag.name`, and the write sets `FeatureFlag.enabled` on that row. A `modelEvaluationId` names the `ModelEvaluation` that cleared the threshold for the pinned version and authorises the enabling; it is recorded as `FeatureFlag.modelEvaluationId`, and it is what the model-flag condition above is checked against. `StaffUser` is `FeatureFlag.lastChangedById`, taken from the acting staff session. The `FeatureFlag` row, not a cache, is the authority on a flag's state, so a restart cannot restore a flag and a disabled flag stays disabled until a staff change turns it on. `fallback` is a `release.md` value reported on the answer and is not stored state.

## Failure codes

`VALIDATION_FAILED` with `fields` for `flag` (`REQUIRED`, `ENUM_MISMATCH`) and `enabled` (`REQUIRED`). `POLICY_VIOLATION` with `cause:"MODEL_EVALUATION_MISSING_OR_FAILED"` and `meta.requiredThreshold` and `meta.capability` when a model flag is enabled without a passing evaluation. `NOT_FOUND`. `FORBIDDEN_ROLE`.
