# ADR-007 — Adopt the v3 scaffold: Specification Map, dotted records, rendered-screen gate

**Status:** Accepted
**Date:** 2026-11-30

## Context

The repository was scaffolded under v1 and upgraded once mid-build to v2. The v3 guide changes four
things that matter to this product:

1. the root manual carries a `## Specification Map` that names each document by purpose, so a worker
   reads the design, quality and screen documents the map declares instead of inferring them;
2. contracts live under `.contracts/` and assets under `.assets/`, keeping the two generated record
   sets out of the top-level application tree;
3. the Definition of Done, Verification, the phase gate and the PR template all require a
   **rendered-screen review** — screens and states rendered at each declared device class, judged
   against the screen's declared focus and the design direction — because behaviour tests cannot
   judge appearance;
4. a UI area's manual carries the seven mandatory composition and craft rules and a visual Definition
   of Done.

The omission of (3) is why Phase 2 reached its gate with six product defects and a UI that satisfied
axe and unit tests while reading poorly: the previous Verification explicitly excluded appearance.

## Decision

Adopt v3 in full:

- move `contracts/` to `.contracts/` and `assets/` to `.assets/`, rewriting every reference in tracked
  files, area manuals, code comments, scripts and configuration;
- rewrite the root manual to the v3 shape, including the Specification Map and the rendered-screen
  review in Verification and the Definition of Done;
- replace the issue and PR templates from the v3 assets, so the phase gate and every PR carry the
  rendered-screen check;
- rewrite `apps/web/AGENTS.md` and `packages/ui/AGENTS.md` as UI area manuals with the seven
  composition and craft rules and the visual Definition of Done;
- record the rendered-screen review as a gate requirement for every phase that renders interfaces.

## Consequences

- Every path that named `contracts/` or `assets/` now names the dotted directories; the documentation
  submodule is untouched and its own links to the specification stay as they are.
- Phase 2 cannot close on behaviour and accessibility alone; its gate must render every declared
  screen and state at mobile, tablet and desktop, in both locales, and report what reads wrong.
- The UI area manuals now make composition the implementer's obligation: a stack of the Components
  table in order is not a screen.
- A future scaffold refresh follows the same rule: compare the map and the area files to the docs and
  the project, update only what changed, and run `check --strict` before reporting.
