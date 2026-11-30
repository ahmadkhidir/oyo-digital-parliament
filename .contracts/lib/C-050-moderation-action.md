---
id: C-050
status: frozen
surface: server-action
entities: [ModerationAction, Comment, Rule, Appeal]
---

# C-050: Moderation action

## Synopsis

**Auth:** Staff session (moderator)

**Surface:** Server action `moderateComment` on `/admin/moderation`

**Spec anchors:** FEAT-006, FEAT-011, NFR-028, EVT-022, EVT-024, `screens/17-moderation-log.md`

**Authority:** Removes, restores, holds for legal review or releases a comment. Every removal requires a `ruleId`; a removal recorded without one is invalid on review and is restored automatically by `C-052`. Removal is a state change, never a delete. A moderator who is the subject of the comment must recuse.

## Request

```json
{
  "commentId": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS",
  "action": "remove",
  "ruleId": "rul_01J9Z3B1C2D3E4F5G6H7J8K9MN",
  "reason": "Names a company and alleges fraud without evidence."
}
```

## Response 201

```json
{
  "ok": true,
  "data": {
    "moderationAction": {
      "id": "mda_01J9ZH1N3P5Q7R9S1T3U5V7WXY",
      "commentId": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS",
      "moderatorId": "stf_01J9Z4D9E2F3G4H5J6K7M8NPQ",
      "action": "remove",
      "ruleId": "rul_01J9Z3B1C2D3E4F5G6H7J8K9MN",
      "reason": "Names a company and alleges fraud without evidence.",
      "reviewStatus": "open",
      "occurredAt": "2026-11-18T11:00:00Z"
    },
    "comment": { "id": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS", "status": "removed" }
  },
  "meta": { "correlationId": "req_01J9Z6M2V4", "asAt": "2026-11-18T11:00:00Z" }
}
```

`restore` yields `reviewStatus:"not_reviewable"` and `comment.status:"restored"`; `hold_for_legal` yields `comment.status:"held_for_legal"` and creates an open LegalReview under `C-053`.

## Failure codes

`VALIDATION_FAILED` with `fields` for `action` (`REQUIRED`, `ENUM_MISMATCH`) and `ruleId` (`REQUIRED` for `remove`, `NOT_FOUND` when retired or unknown). `POLICY_VIOLATION` with `cause:"MODERATOR_IS_SUBJECT"`; the case must be reassigned under `C-052`. `CONFLICT_ALREADY_DECIDED` when the comment is already in the requested state. `LEGAL_HOLD` when an open LegalReview blocks the action. `FORBIDDEN_ROLE`.
