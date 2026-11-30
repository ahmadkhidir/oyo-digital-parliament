---
id: C-073
status: frozen
surface: rpc
entities: [Comment, Rule, ModerationAction, Appeal, Submission]
---

# C-073: Discourse boundary

## Synopsis

**Auth:** Internal only

**Surface:** Internal RPC `discourse.*`

**Spec anchors:** FEAT-006, FEAT-011, FEAT-014, `architecture.md` Discourse Service

**Authority:** Owns Comment, Rule, ModerationAction and Appeal. A removal is a state change and never a delete. Every removal cites an active Rule. A removal without a rule is invalid and is restored when the case reaches review.

## Request

```json
{
  "operation": "createComment | listComments | applyModerationAction | createAppeal | decideAppeal | listOpenRemovals | listRules | attachRoutingFlag",
  "args": {
    "commentId": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS",
    "submissionId": "sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST",
    "moderatorId": "stf_01J9Z4D9E2F3G4H5J6K7M8NPQ",
    "ruleId": "rul_01J9Z3B1C2D3E4F5G6H7J8K9MN",
    "action": "remove | restore | hold_for_legal | release_from_legal",
    "reason": "…"
  }
}
```

## Response 200

```json
{
  "operation": "applyModerationAction",
  "result": {
    "moderationAction": { "id": "mda_01J9ZH1N3P5Q7R9S1T3U5V7WXY", "commentId": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS", "moderatorId": "stf_01J9Z4D9E2F3G4H5J6K7M8NPQ", "action": "remove", "ruleId": "rul_01J9Z3B1C2D3E4F5G6H7J8K9MN", "reason": "…", "reviewStatus": "open", "occurredAt": "2026-11-18T11:00:00Z" },
    "comment": { "id": "cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS", "status": "removed" }
  }
}
```

## Failure codes

`VALIDATION_FAILED` with `fields:{"ruleId":"REQUIRED"}` for a removal. `POLICY_VIOLATION` with `cause:"MODERATOR_IS_SUBJECT"` or `cause:"RULE_RETIRED"`. `CONFLICT_ALREADY_DECIDED` for a decided appeal or an unchanged status. `NOT_FOUND`. `LEGAL_HOLD`.
