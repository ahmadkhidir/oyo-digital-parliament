# ADR-006: Interfaces live in a contracts directory

- Status: Accepted
- Date: 2026-11-29
- Supersedes: none

## Context

The frozen interfaces shipped as one root file, `CONTRACTS.md`, at version 1.6.5. It held every
surface in one place: public HTTP reads, server actions, internal boundaries, scheduled jobs and the
cross-cutting conventions they share. That worked while the set was small, but ninety-three entries in
a single file have three costs:

1. A change to one interface is a diff against a document that every other interface shares, so review
   and blame mix unrelated boundaries.
2. Each surface has a different natural format — an HTTP operation has a method, path and status codes;
   a server action or a scheduled job does not — and one markdown file cannot express both without
   inventing a house format for the HTTP side.
3. Entity shapes were retyped beside the interfaces, so a `schema.md` change could leave the contract
   describing a property the schema no longer defines.

## Decision

Move the interfaces to `contracts/`, one file per interface, named `C-###-<slug>.<ext>`, with one index
row per file in `contracts/README.md` and the profiles, status vocabulary and conformance commands in
`contracts/AGENTS.md`. The identifiers, field names, enum values, status codes, error codes and
behaviour are unchanged; the move is structural.

1. **Profile per surface.** HTTP/JSON route handlers use OpenAPI 3.1: one root `contracts/api/openapi.yaml`
   with a `paths` map and one Path Item per interface under `contracts/api/paths/`. Server actions,
   internal RPC, scheduled jobs and cross-cutting conventions use structured markdown with front matter,
   under `contracts/lib/` and `contracts/cli/`, because their shape is a request and response body, not a
   transport. An interface with more than one transport stays one file and records the transport in its
   synopsis.
2. **Entity schemas are generated, not authored.** `contracts/schemas/<Entity>.json` is emitted from
   `docs/OyoDigitalParliament/schema.md` with `scaffold.mjs entities --emit`. Contracts reference those
   schemas instead of retyping a property, and a stale emitted file is a check failure rather than a hand
   edit.
3. **One index, no drift.** Every contract file has a row in `contracts/README.md` and every row resolves
   to a file whose name starts with its ID. `C-###` stays the durable anchor cited by issues, pull
   requests and code docstrings.
4. **Status lives in the file.** `frozen`, `implemented` and `frozen-revision-N` are recorded in each
   contract file, not in the index, so a status cannot appear twice and drift.

## Consequences

- Root `AGENTS.md`, the task and change-request templates, and every area manual now point at
  `contracts/` rather than `CONTRACTS.md`; the old file is removed.
- A contract review is a review of one file. The interface's status, entities and profile are visible
  without reading the rest of the set.
- The OpenAPI document can be linted with a standard tool (`@redocly/cli`) and diffed for breaking
  changes with `oasdiff`; the markdown profiles are checked through the scaffold's contract check and
  their consumers' conformance suites.
- `contracts/schemas/` is generated output: a `schema.md` change requires an `entities --emit` run in the
  same pull request that changes the specification.
- The status vocabulary and the change protocol are unchanged; a post-freeze change is still a
  `change-request` issue and a pull request that updates the contract file and both implementing sides.
