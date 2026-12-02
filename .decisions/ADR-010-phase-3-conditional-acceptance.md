# ADR-010: Phase 3 is conditionally accepted with tracked debt

- Status: Accepted
- Date: 2026-12-02

## Context

The Phase 3 gate (#369) ran once. The full suite passes (2,349 tests), the build, lint, typecheck, migration check and boot are green, and the deterministic discussion, moderation and legal paths work end to end. The gate found:

- NFR-052 has no labelled set (#379), so the moderation-routing flag cannot be turned on;
- `C-049`, `C-051` and `C-053` declare HTTP read surfaces that do not exist (#392);
- a legally taken-down comment does not reach the moderation log (#393);
- the document `lang` and title disagree with a signed-in member's locale (#351, already Phase 2 debt);
- screen 17's "No rule cited" state cannot be produced under the database constraint, and the rule set cannot express "permits" versus "justifies removal" (#373);
- no product path creates the moderator, external-reviewer or legal-reviewer accounts (#157).

The contract/spec gaps #371, #373 and #375 remain open. The code follows the nearest frozen rule.

## Decision

Phase 3 is conditionally accepted. The findings are tracked as issues parented to #358 and remain blockers of #369. The phase gate and phase stay open; #358 is not marked done, and the launch gate must not treat Phase 3 as verified. Phase 4 may start by decision.

The moderation-routing flag stays off until #379 is supplied and a passing NFR-052 run is recorded. No set is fabricated.

## Consequences

- The phase is not "done" per the Definition of Done; #369 remains the tracker.
- The deterministic path is the shipped moderation path; the model path is unverified and off.
- The debt is finite and named: #379, #392, #393, #351, #371, #373, #375, #157.
- Phase 4 planning starts while #358 stays open; the roadmap order is overridden deliberately, not silently.
