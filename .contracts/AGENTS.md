# .contracts

The frozen boundaries between parties: resident and server, member and staff, service and service,
worker and record. A contract states a boundary — its shape, transport, codes and guarantees. It never
carries behaviour, and it never carries an entity definition that `docs/OyoDigitalParliament/schema.md`
owns.

Root `AGENTS.md` is the coordinator's manual: read it for repository-wide workflow, dispatch, and verification gates.

## Scope

This directory owns the wire shape of every interface in the frozen set: the method and path, who may
call it, the request and response bodies, the status and failure codes, and the guarantees that surround
them. It succeeds the single-file `CONTRACTS.md` at version 1.6.5; the identifiers, field names, enum
values, status codes and behaviour are unchanged.

It does not own the entities. `docs/OyoDigitalParliament/schema.md` defines every entity and every
property, and `schemas/<Entity>.json` is emitted from it. It does not own handlers, resolvers, query
code or runtime; those live in the consuming area. Generated clients, types, stubs and mocks are derived
output and live in the consuming area, never here. The issue's `Own` paths are binding; everything
outside `Own` is read-only.

Read-only inputs: `docs/OyoDigitalParliament/schema.md` for entities and properties;
`docs/OyoDigitalParliament/architecture.md` for the boundary and its protocol;
`docs/OyoDigitalParliament/overview.md` for the surfaces the product ships;
`docs/OyoDigitalParliament/screens.md` and `features/` for the behaviour the boundary serves.

## Structure

| Path | Holds |
|---|---|
| `README.md` | The index: one row per contract with its ID, interface, boundary, entities and file. |
| `AGENTS.md` | This manual: profiles, writing rules, status vocabulary and Definition of Done. |
| `api/openapi.yaml` | The HTTP/JSON root: `info`, `servers`, `components.securitySchemes` and the `paths` map. |
| `api/paths/C-###-<slug>.yaml` | One Path Item per HTTP interface, each referenced from `api/openapi.yaml`. |
| `lib/C-###-<slug>.md` | Server actions, internal RPC and cross-cutting conventions as structured markdown. |
| `cli/C-###-<slug>.md` | Scheduled jobs as structured markdown. |
| `schemas/<Entity>.json` | The 32 entity schemas emitted from `schema.md`. Generated, never edited by hand. |

Placement rules:

- **A new HTTP interface** adds one file under `api/paths/` and one entry in the `paths` map of
  `api/openapi.yaml`. The file is the Path Item object itself, so `operationId`, parameters, request
  body, responses and headers all live there. An interface that covers two paths, such as the two
  operational probes in `C-091`, keeps one file and exposes both Path Items under a `paths` key; the
  root references each with a JSON pointer fragment.
- **A new server action, internal RPC or cross-cutting convention** adds one file under `lib/`. Its
  front matter names the surface, and its body carries the synopsis, request shape, response shape,
  failure codes and guarantees. An entry that also has an HTTP transport, such as `C-002`, `C-012` and
  `C-092`, records that transport in its synopsis and stays one file rather than splitting across
  profiles.
- **A new scheduled job** adds one file under `cli/` with `surface: job`. The job's schedule is part of
  its surface statement, because the schedule is what the boundary promises.
- **A new entity** is a specification change in `schema.md` first, then an `entities --emit` run that
  writes `schemas/<Entity>.json`. No contract file defines an entity property.

## Task rules

- Work only inside the issue's `Own` paths; everything outside `Own` is read-only.
- Code tasks never write under `docs/`. A doc gap becomes a `doc-gap` issue.
- Commit only your owned paths. Conventional Commits linking spec and issue: cite the anchor the specification map defines, and `Fixes #<n>`. Never `git add -A`.
- Branch from `main` with `<class>/<issue-number>-<slug>` (e.g. `implement/12-feat-001-auth`), open a PR, never push to `main`.
- In code and tests, cite the durable anchors the specification map defines (`FEAT-###, NFR-###, EVT-###, C-###, A-###`), or `C-###`. Commits and PRs link the spec and the GitHub issue.
- Implement all states, schemas, and events assigned to your area; never leave stubbed states or skip declared non-happy paths.
- Never log or commit secrets, tokens, or unmasked identity; credentials live in the secret store.
- Document code inline with docstrings and comments on non-obvious logic; skip trivial comments. Never create ad-hoc markdown documentation files.
- Write lean unit tests for the behavior your issue names.
- If a contract is wrong or incomplete, report a change request; never deviate.
- Execute strictly against the assigned issue contract. Never modify files outside your owned paths. If feedback or findings uncover defects outside your scope, report back to the coordinator for triage rather than performing out-of-scope edits.
- Do not reinvent the wheel: prefer established, battle-tested ecosystem packages over bespoke implementations. Research standard libraries and agree with the user before adding or changing external dependencies.
- Check the harness for capabilities that fit the task — installed skills, MCP servers, and tools — and use the ones that apply. They add capability and never replace these rules; when none applies, proceed from them.
- Packages and dependencies belong strictly in this area's coordinating manifest, never in `AGENTS.md`.
- If blocked, state the assumption or ask for clarification before proceeding.
- When a fact resists you, verify it with evidence before falling back on recall.
- User-facing copy reads as human-written.

## Profiles

A contract file is one interface on one surface. Its format is that surface's profile; its ID, folder
placement, status, entity names and change protocol are identical on every profile. Only the profiles
this product declares exist.

| Surface | Folder | Format | Metadata | Lint | Breaking change | Conformance |
|---|---|---|---|---|---|---|
| HTTP / JSON | `api` | OpenAPI 3.1 | `x-contract-*` keys | `npx @redocly/cli lint .contracts/api/openapi.yaml` | `npx oasdiff` | Schemathesis or Prism against the running app |
| Library, RPC, server action | `lib` | structured markdown | front matter | — | — | consumer smoke suite |
| CLI or scheduled job | `cli` | structured markdown | front matter | — | — | CLI acceptance tests |

The HTTP profile references entity properties rather than retyping them:
`../../schemas/<Entity>.json#/properties/<name>` from a file under `api/paths/`. The structured
markdown profiles carry the shapes as JSON examples and name the entity in front matter, because a
server action has no schema document of its own.

## Writing a contract

1. Read the specification: `schema.md` for entities, `architecture.md` for the boundary and its
   protocol, `overview.md` for the surfaces the product ships, and `screens.md` plus `features/` for the
   behaviour the boundary serves.
2. Write one file per interface at `C-###-<slug>.<ext>` and add one row to `README.md`. Never add a row
   without a file, and never add a file without a row.
3. Carry metadata in the profile's own form:
   - HTTP: `x-contract-id`, `x-contract-status`, `x-contract-entities` and the traceability keys
     `x-contract-surface`, `x-contract-auth` and `x-contract-spec`.
   - Structured markdown: front matter with `id`, `status`, `surface` and `entities`, using the values
     `server-action`, `rpc`, `job` or `cross-cutting` for `surface`.
   List every entity the interface reads or writes by its exact `title` in `schema.md`, in an inline
   YAML array. An interface that touches no entity carries `[]`.
4. Take each projected entity property from `schemas/` by `$ref` where the profile allows it. Never
   retype a property's name, type, enum, format or constraint.
5. Label every field that no entity defines as transport-only when it belongs to the `C-001` envelope
   (the `meta`, `page`, `ok`, `error` and header shapes, the correlation identifier, the rate-limit
   triple, `nextScreen`, `recoveryPath` and the degraded markers). A figure or projection this interface
   computes — a count, an answer rate, a reconciliation note — is labelled as a contract field rather
   than a transport field.
6. Keep the entry's auth, request and response shapes, status codes, error codes, authority statement
   and spec anchors. A structural move never changes a field name, enum value, status code, error code
   or behaviour.
7. Run the checks below and leave no placeholder token, `TODO`, `{{...}}` or `C-###` stub behind.
8. Report back with the contract IDs, the file count per profile, the entities emitted, and the check
   result.

## Rules

- **A contract is a specification, not code.** No handler, resolver, query or runtime lives here.
- **One interface, one file.** The `C-###` in the filename is the durable anchor that issues, pull
  requests and code docstrings cite.
- **IDs are permanent.** Never renumber or reuse a `C-###`. A retired contract keeps its number.
- **Entity names come from `schema.md`.** Use the exact `title`; a new or renamed property is a
  specification change first, then a contract change.
- **`frozen` is a promise.** Implemented code conforms to it. A change after freezing is a
  `change-request` issue and a pull request that updates both sides.
- **The index never drifts.** Every contract file has a row; every row has a file, and the file name
  starts with the row's ID.
- **`schemas/` is generated.** Regenerate from `schema.md` with the scaffold script's `entities --emit`;
  a stale file is a check failure, not a hand edit.
- **No personal data in an example.** An example identifier, name or telephone number is clearly
  synthetic and no real record appears in this directory.

## Status

- `frozen` — both sides agree; implementation may start.
- `implemented` — shipped and conforms.
- `frozen-revision-N` — changed after freezing; the revision number is permanent.

Status lives in each contract file, in `x-contract-status` or in front matter. The index does not carry
a status column, because a status that appears twice drifts.

## Checks

- `node "C:\Users\khidi\.agents\skills\vanguard-scaffold\scripts\scaffold.mjs" check` — the contracts
  tree reports no error: every file carries an ID and a status, every entity name resolves to a
  `schema.md` title, every README row resolves to its file, and every generated schema is current.
- `node "C:\Users\khidi\.agents\skills\vanguard-scaffold\scripts\scaffold.mjs" entities --emit` — every
  schema is byte-current; a `written` line means a hand edit or a stale generation.
- `npx @redocly/cli lint .contracts/api/openapi.yaml` — the OpenAPI document and every referenced Path
  Item validate.
- A placeholder scan (`rg -n` for the reserved tokens listed in the scaffold's contract check) returns
  nothing; no unpopulated angle-bracket token, collection stub or `{{...}}` remains in a contract file.

## Definition of Done

- Every touched interface has one file and one index row, and the profile's lint passes.
- Every entity name in metadata resolves to a `title` in `docs/OyoDigitalParliament/schema.md`.
- Generated entity schemas are current and no schema file was hand-edited.
- Every entity property in an HTTP contract is a `$ref` to `schemas/`, not a retyped shape.
- Transport-only fields are labelled, and every entry keeps its auth, shapes, codes, authority and
  spec anchors.
- No placeholder token, `TODO`, `{{...}}` or stub remains.
- A post-freeze change has its `change-request` issue recorded and both sides updated.
