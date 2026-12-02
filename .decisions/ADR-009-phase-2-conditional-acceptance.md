# ADR-009: Phase 2 is conditionally accepted with tracked debt

- Status: Accepted
- Date: 2026-12-02

## Context

The Phase 2 gate (#217) ran three times. The first run found four defects and the second found eight; both sets were fixed. The third run found four shipped defects and a set of verification gaps: the withheld legal note is stored as English copy, the document `lang` disagrees with a signed-in member's locale, the Quarterly report card link 404s, the "already backed" state has no route to the record, NFR-003 was measured on ten ledger entries rather than five thousand, NFR-007 has a single sample above its p95 bar, the paint metric was not measured on throttled 3G, no literal screen-reader pass was possible, and the phase telemetry/C-086 slice names events and surfaces the phase does not ship.

The full suite, build, lint and typecheck are green, and the phase's core journeys work end to end: submit, back, decide, the ledger, the register, My Record, the queue and the composer. Time is not on the side of a fourth full gate cycle.

## Decision

Phase 2 is conditionally accepted. The remaining defects and verification gaps are tracked as issues parented to #203 and remain blockers of #217. Phase 3 (Debate Under Rules) starts now.

The gate #217 stays open and must pass before launch. Closing #203 as "done" and treating Phase 2 as verified are both refused until the debt is paid.

## Consequences

- The phase is not "done" per the Definition of Done; the gate remains the tracker.
- The launch and release gate must not treat Phase 2 as verified.
- Phase 3 planning starts while #203 remains open. The roadmap order is overridden deliberately, not silently.
- The debt is finite and named: each item is an issue with its own `Own` paths and criteria.
