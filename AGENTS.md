# Oyo Digital Parliament — build guide

This repository is built from its specification by whichever coding agent is working in it. The rules
live with the code: this file coordinates the build, and the nearest `AGENTS.md` in a folder governs
work in that folder.

## Source of truth

The specification is `docs/OyoDigitalParliament/`, mounted at `docs/` as a git submodule from
`https://github.com/ahmadkhidir/oyo-digital-parliament-docs`. The documentation repository is
authoritative and private; this application repository is public. A code task treats the specification
as strictly read-only.

A build task never edits the specification. A gap in it becomes a `doc-gap` issue, not an assumption
and not a silent change.

### Specification modifications & subagent isolation

The specification is modified only in these situations:

1. **Unsettled requirement (`doc-gap`):** an implementation or verification task discovers an
   unhandled edge case, a missing data field, ambiguous behaviour, or a conflicting requirement. The
   worker pauses, logs the `doc-gap` issue, and halts implementation on that path.
2. **User-directed change:** the user requests a scope adjustment, a new feature, or a requirement
   revision.
3. **Architectural or platform shift:** a structural, scaling, or environmental change requires
   updating the architecture, data, or quality document the map names.

**Mandatory subagent isolation:** a specification change never runs inside an active coding or
debugging session. The coordinator dispatches an isolated subagent targeting `docs/` with a clean
context window. That subagent loads `docs/AGENTS.md`, aligns with the user, updates the product under
`docs/OyoDigitalParliament/`, commits and pushes in the documentation repository, and the application
session resumes only after the pointer is bumped.

## Specification Map

**Specification:** `docs/OyoDigitalParliament/`
**Docs root:** `docs`
**Product:** Oyo Digital Parliament
**Authoring:** `authoring-bprd`
**Validation:** `python <authoring-bprd>/scripts/validate_bprd.py OyoDigitalParliament`
**Anchors:** `FEAT-###`, `NFR-###`, `EVT-###`, `C-###`, `A-###`

| Purpose | Document | Read it for |
|---|---|---|
| Scope | `docs/OyoDigitalParliament/overview.md` | What the product is, who it serves, and what it refuses to be |
| Users | `docs/OyoDigitalParliament/user-personas.md` | Residents, campaign staff, reviewers, and the devices and languages they use |
| Behaviour | `docs/OyoDigitalParliament/features.md` | Capabilities, rules, acceptance criteria, edge cases |
| Behaviour | `docs/OyoDigitalParliament/features/` | One file per capability, with its acceptance criteria and edge cases |
| Design | `docs/OyoDigitalParliament/branding.md` | Design character, palette, type, spacing, component tokens, asset style |
| Flow | `docs/OyoDigitalParliament/user-flow.md` | The journeys a person follows between screens |
| Screens | `docs/OyoDigitalParliament/screens.md` | Screen inventory and shared components |
| Screens | `docs/OyoDigitalParliament/screens/` | One file per screen: components, states, visual focus, device classes |
| Roadmap | `docs/OyoDigitalParliament/roadmap.md` | Delivery phases and their order |
| Architecture | `docs/OyoDigitalParliament/architecture.md` | Services, boundaries, data stores, deployment shape |
| Data | `docs/OyoDigitalParliament/schema.md` | Entities, properties, enums, relationships |
| Interfaces | `docs/OyoDigitalParliament/architecture.md` | Protocols and the boundaries contracts describe |
| Quality | `docs/OyoDigitalParliament/nfr.md` | Quantitative bars, accessibility, availability, model quality |
| Analytics | `docs/OyoDigitalParliament/analytics.md` | Event taxonomy and properties |
| Operations | `docs/OyoDigitalParliament/operations.md` | Roles, admin, incidents, model-quality response |
| Release | `docs/OyoDigitalParliament/release.md` | Environments, flags, rollout, go-live, rollback |
| Risks | `docs/OyoDigitalParliament/risk-log.md` | Registered risks and their mitigations |
| Assets | `docs/OyoDigitalParliament/branding.md` | Asset classes and the style each follows |
| Assets | `docs/OyoDigitalParliament/screens.md` | Screen-declared assets |

## Where truth lives

| Question | Source | How to read it |
|---|---|---|
| What to build | the `## Specification Map` | the document its purpose row names |
| Current phase | Lowest open `phase` issue | `gh issue list --label phase --state open` |
| Task scope | Issue body | `gh issue view <n>` |
| Ready work | Blocked-by links | `gh issue list --state open`, then `gh issue view <n> --json blockedBy` |
| Task status | Issue state | `gh issue view <n> --json state` |
| In flight | Pull requests | `gh pr list --state open` |
| Why a choice | `.decisions/` | `ls .decisions/`, `git log -- .decisions/` |
| Interfaces | `.contracts/` | the `C-###` file and its index row in `.contracts/README.md` |
| Asset paths | `.assets/ASSETS.md` | the `A-###` row |
| Area rules | nearest `AGENTS.md` | `git ls-files '*AGENTS.md'` |
| Done | this file | Definition of Done and Verification |

State that changes per task or phase lives in GitHub. Decisions that outlive a task live in this
repository. Never copy live state into a file.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript 5.x, `strict` | One language across client, domain, data and worker |
| Runtime | Node.js 24 LTS | Current LTS, native `fetch`, stable test interop |
| Application | Next.js App Router + React, one deployable | SSR with hydration, progressive-enhancement forms, role-scoped `/admin` |
| Workspace | pnpm 10 workspaces + Turborepo | Parallel area builds and cached tasks |
| Database | PostgreSQL 16 + Drizzle ORM and drizzle-kit | Relational authority, transactional decisions, full-text search |
| Cache / sessions / limits | Redis 7 | Cached public pages, session state, rate-limit counters |
| Search | PostgreSQL full-text search (`tsvector`) | One fewer datastore for a small corpus |
| Object storage | S3-compatible bucket | Exports, report cards, handover archive, evaluation artefacts |
| SMS | Nigerian SMS gateway behind a provider port | OTP delivery and decision notices; swappable |
| Model access | One Inference Gateway, provider-agnostic and pinned per capability | De-identification, timeouts, ceilings, flags in one place |
| Styling | Tailwind CSS driven by generated design tokens | Tokens come from `branding.md`; no hardcoded palette or type scale |
| Localisation | Externalised message catalogue, en-NG and yo-NG | Yoruba is a launch locale |
| Tests | Vitest, Testing Library, k6 | Unit, component and load |
| Browser verification | Browse MCP, driven by the agent | Flows, rendered screens, console/network, accessibility passes against the built, booted application (ADR-008) |
| Lint & format | ESLint 9 flat config, Prettier | Import boundaries, copy discipline, accessibility rules |
| CI/CD | GitHub Actions | Build, lint, typecheck, unit, migration checks |
| Hosting | Docker containers, one Nigerian region, rolling replacement | Member data stays in Nigeria |
| Observability | Structured logs, audit log, uptime monitor, product events | No personal data in operational logs |

Changing a stack choice is a decision: record it in `.decisions/` and update this table.

## Repository structure

```text
.
├── AGENTS.md                     # coordinator manual (this file)
├── README.md                     # human-facing repository guide
├── .decisions/                   # append-only architecture decisions
├── .github/                      # issue, PR and CI configuration
├── .contracts/                   # frozen interfaces, one file per C-###
│   ├── README.md                 # the index: one row per contract
│   ├── AGENTS.md                 # profiles, status vocabulary, conformance checks
│   ├── api/                      # OpenAPI 3.1 root and one Path Item per HTTP interface
│   ├── lib/                      # server actions, internal RPC, cross-cutting conventions
│   ├── cli/                      # scheduled jobs
│   └── schemas/                  # entity schemas emitted from schema.md
├── .assets/                      # visual asset ledger and source files
│   ├── AGENTS.md                 # asset area manual
│   ├── ASSETS.md                 # slot ledger and prompt families
│   ├── brand/                    # mark, lockup, favicon and app icons
│   ├── icons/                    # pillar and interface glyphs
│   ├── status/                   # status markers
│   ├── fonts/                    # the two licensed font files
│   └── social/                   # share cards
├── docs/                         # specification submodule (read-only from code tasks)
│   └── OyoDigitalParliament/     # the document set
├── apps/
│   └── web/                      # Next.js application: public record + /admin
├── packages/
│   ├── domain/                   # business rules and use-case orchestration
│   ├── db/                       # PostgreSQL schema, migrations, repositories
│   ├── ui/                       # design tokens, primitives, record components
│   ├── inference/                # inference gateway and evaluation harness
│   └── platform/                 # config, SMS, object storage, Redis, clock, IDs
├── services/
│   └── worker/                   # scheduled obligations
├── infra/                        # local environment contract for the Compose stack
├── scripts/                      # CI, local-service and boot-verification tooling
└── docker-compose.yml            # PostgreSQL, Redis, object storage, SMS sink
```

## Area rules

Area rules live in the nearest `AGENTS.md`: any coding agent working in the area loads them. Read the
nearest `AGENTS.md` at or above the issue's `Own` paths. List them with
`git ls-files '*AGENTS.md'`.

| Area | Manual | Responsibility |
|---|---|---|
| `apps/web` | `apps/web/AGENTS.md` | Next.js routes, actions, route handlers, session enforcement, i18n, caching, telemetry |
| `packages/domain` | `packages/domain/AGENTS.md` | Business invariants and use cases; framework-agnostic, port-driven |
| `packages/db` | `packages/db/AGENTS.md` | Schema, migrations, repositories, indexes, full-text search, idempotency |
| `packages/ui` | `packages/ui/AGENTS.md` | Design tokens, primitives, record components, composition and craft |
| `packages/inference` | `packages/inference/AGENTS.md` | The only model egress; four capabilities, de-identification, evaluation |
| `packages/platform` | `packages/platform/AGENTS.md` | Configuration, SMS, object storage, Redis, clock, identifier adapters |
| `services/worker` | `services/worker/AGENTS.md` | Scheduled jobs: overdue check, report cards, anomaly review, pre-warm, backups, handover |
| `infra` | `infra/AGENTS.md` | Local environment contract: one variable list, placeholder-only `.env.example` |
| `scripts` | `scripts/AGENTS.md` | CI, local-service and boot-verification tooling |
| `.assets` | `.assets/AGENTS.md` | Asset slots and generated visual files |
| `.contracts` | `.contracts/AGENTS.md` | Interface profiles, status vocabulary, conformance commands |
| `docs` | `docs/AGENTS.md` | Specification work, in the documentation repository |

Code ownership is not enforced by `CODEOWNERS`; the issue's `Own` paths and the nearest `AGENTS.md`
are the boundary.

## Work classes

Every task is exactly one class:

- `implement` — writes product code, configuration, and tests for the behaviour it adds.
- `fix` — corrects a defect against an existing requirement.
- `refactor` — restructures existing code with no behaviour change.
- `verify` — writes test files and test configuration only, under the phase gate.
- `spec` — writes only under `docs/OyoDigitalParliament/`, governed by `docs/AGENTS.md`, always in an
  isolated subagent.
- `asset` — writes asset paths only, governed by `.assets/AGENTS.md` and `.assets/ASSETS.md`.
- `chore` — tooling, CI, or repository plumbing with no product behaviour.

## Build workflow

1. **Read the specification.** Resolve the `## Specification Map` and read the documents it names at
   plan level: scope, users, behaviour, design, roadmap, architecture, data, interfaces, quality,
   analytics, operations, release, risks, assets. The docs are the authority; recall is not.
2. **Adopt the roadmap.** Take `roadmap.md`'s phases in their order as the build order. Do not
   re-sequence or re-group them. The phases are: Foundations; The Record Opens; Debate Under Rules;
   Every Ward; Reporting; Continuity; Sessions. If the roadmap is silent on order, raise a doc gap.
3. **Phase 0: Foundation.** Before any roadmap feature phase, Phase 0 must be drafted, executed, and
   verified. It establishes:
   - the pnpm workspace, Turborepo pipeline, Node 24 pin, strict TypeScript base, and every area
     manifest;
   - verified Git and GitHub infrastructure: remote, `phase` label, `gh` CLI with sub-issues and
     blocked-by dependencies, protected `main`;
   - verified commands for build, test, boot, lint, typecheck, migrations and evaluation;
   - CI/CD in `.github/workflows/ci.yml`;
   - a base test harness and a boot check against disposable PostgreSQL and Redis;
   - design tokens and the theme layer generated from `branding.md`, with a token audit proving no
     screen inlines a value;
   - the base telemetry client and event dispatcher from `analytics.md`, with the fixed taxonomy and
     no free-text properties;
   - `/healthz` and `/readyz`, structured logging with no personal data, the migration harness, and the
     local Compose stack;
   - the initial schema migration and deterministic seeds from `schema.md`, including the ward seed;
   - the SMS provider port, model provider port and object-storage adapter, each with a test double;
   - foundational assets: every Phase 0 brand asset in `.assets/ASSETS.md`, after any branding gap is
     settled.
   Roadmap phases are strictly blocked by Phase 0.
4. **Confirm frozen contracts.** Verify that every `.contracts/` file a task cites is `frozen` before
   dispatch. A change after `frozen` is a `change-request` issue and a PR that updates both sides.
5. **Draft the dispatch plan.** One phase issue for Phase 0 and one per roadmap phase, each parented
   with child task issues.
   - **Declare the Phase Specification Slice:** record the complete slice the phase delivers:
     features (`FEAT-###`), screens (`screens/*.md`), design direction (`branding.md`), data entities
     (`schema.md`), contracts (`.contracts/` `C-###`), telemetry (`EVT-###`), NFRs (`nfr.md`), and the
     relevant launch gates.
   - **Decompose across areas and contracts for parallel dispatch:**
     - *Client and presentation:* `apps/web` and `packages/ui`, mapped to the screen and design
       documents, theme tokens, and frozen contracts.
     - *Services and data:* `packages/domain` and `packages/db`, mapped to contracts, the data
       document, and service NFRs.
     - *Model and intelligence:* `packages/inference`, mapped to capability behaviour and the judged
       bars in `nfr.md`.
     - *Scheduled obligations:* `services/worker`, mapped to worker contracts and recovery rules.
   Every task carries `Depends on` — the issues that must close first, or `none`. Tasks in different
   areas bound to a frozen contract run concurrently. Present the tree and create nothing yet.
6. **Create the plan on agreement.** Confirm the `phase` label exists, create the phase issues in
   order, then each task with `gh issue create --parent <phase>`, then every dependency with
   `gh issue edit <n> --add-blocked-by <dep>`.
7. **Ask about dispatch.** With the issues in GitHub, ask once whether to dispatch subagents or work
   them in this session.
8. **Gate each phase.** The gate is a `verify` task parented to the phase and blocked by every other
   task in it. When those tasks close, verify the deliverable against the full Specification Slice and
   the full regression suite, including the rendered-screen review. Close the phase only when the gate
   passes.

## Dispatch

The user decides who does the work. Once the plan exists, ask once whether to dispatch subagents or
work the issues in this session.

- **Draft, approve, then create.** Phase issues, task issues and dependencies are a draft until the
  user agrees.
- **The graph is the schedule.** A task is ready when it is in the lowest open phase and every issue
  blocking it is closed. Tasks with no edge between them may run in any order. The parent phase groups
  its tasks; it does not order them.
- **A frozen contract is a precondition.** An issue whose `C-###` is not `frozen` in its `.contracts/`
  file is not ready, even with blockers closed.
- **Subagent dispatch prompt.** The prompt is strictly the issue identifier:

  ```text
  Issue: #<number>
  ```

  Never restate the description, acceptance criteria, or boundaries. The subagent runs
  `gh issue view <number>` to read the task contract.
- **Task execution.** A worker reads the nearest `AGENTS.md` at or above its `Own` paths and the
  documents they name, stays inside `Own`, and reports on completion.
- **Parallel work uses worktrees.** Two or more concurrent tasks each work in their own worktree and
  open a PR; never share the primary checkout.
- **Tasks are leaves.** Only a phase issue has sub-issues. A phase issue is never dispatched.
- **Spec isolation.** A `spec` task or a `doc-gap` resolution always runs in an isolated subagent
  targeting `docs/`.

## In-flight feedback and defect triage

When the user points out a defect, a missing behaviour, or a desired change in conversation, never jump
directly into editing code.

1. **Inspect and trace first.** Inspect the code, the tests, and the specification; identify the true
   root cause and every affected surface.
2. **Conduct a diagnostic interview.** Establish whether the feedback is an implementation bug against
   the existing specification or a shift in requirements, and whether adjacent screens follow the same
   pattern.
3. **Consolidate and propose the scope.** Present one comprehensive diagnosis and plan.
4. **Contract-first execution.**
   - Defects: a `Class: fix` task parented to the active phase, with exact `Own` boundaries.
   - Requirement shifts: an isolated `docs/` subagent first, then implementation tasks.
   - Boundary changes: a `change-request` issue for the `C-###`, then the contract file.
   - Data-model changes: the data document first, then regenerated `.contracts/schemas/`, then the
     contracts that select the changed property.

## Task contract

Every task is an issue from `.github/ISSUE_TEMPLATE/task.md`, parented to its phase issue, with:

- `Class` — implement, fix, refactor, verify, spec, asset, or chore.
- `Own` — the paths the task may write; everything outside `Own` is read-only. The nearest
  `AGENTS.md` governs.
- `Depends on` — the issue numbers that must close first, or `none`. The blocked-by links mirror this
  line; the issue body is the record.
- `Contract` — the `C-###` it implements, or `none`.
- `Specification` — the purposes and anchors the map defines for this task.
- `Criteria` — where the acceptance criteria live. A screen task names the screen's declared focus, its
  declared states, and the design direction `branding.md` states.

A task closes when its PR merges and the issue closes.

## Contracts

`.contracts/` holds one file per interface, `C-###-<slug>.<ext>`, one index row per file in
`.contracts/README.md`, and one manual in `.contracts/AGENTS.md` that carries the profile table and each
profile's conformance command.

The file format is the profile for its surface. This product uses two:

- **OpenAPI 3.1** for HTTP/JSON route handlers: `.contracts/api/openapi.yaml` with a `paths` map, and one
  Path Item per interface under `.contracts/api/paths/`.
- **Structured markdown** with front matter for server actions, internal RPC, scheduled jobs, and
  cross-cutting conventions, under `.contracts/lib/` and `.contracts/cli/`.

The index and the tree never drift: every file has a row, every row resolves to a file whose name
starts with its ID, and `C-###` is the permanent anchor issues, PRs and code cite.

A contract is a specification, not code. Entity properties come from `schema.md` and are referenced,
never retyped. `.contracts/schemas/` holds them as JSON Schema, generated with
`node "C:\Users\khidi\.agents\skills\vanguard-scaffold\scripts\scaffold.mjs" entities --emit` and never
edited by hand.

`frozen` means both sides agree; `implemented` means it shipped and conforms; `frozen-revision-N`
means it changed after freezing. A change after `frozen` is a `change-request` issue and a PR that
updates both sides.

## Assets

`.assets/ASSETS.md` is the ledger: one row per slot (`A-###`), plus one family block per family with the
canonical prompt, settings, palette, invariants and variants. `.assets/AGENTS.md` is the asset area's
manual. The user is the sole authority on what exists and where; agents read the ledger and never
invent a missing asset. Asset work writes only the asset paths its issue owns.

## Definition of Done

A task is done when:

- its unit tests pass;
- it conforms to the frozen `C-###` contract;
- only its owned paths changed;
- all states and specifications assigned to it are fully implemented;
- when it renders a visual interface, every declared screen and state was rendered and viewed at each
  declared device class, the screen's declared focus owns the first view, and the result reads the
  design direction `branding.md` states;
- no placeholder, stub, or `TODO` remains;
- the build and boot still work;
- user-facing copy reads as human-written and is externalised for both launch locales;
- it moves no personal data into a log, a cache key, a URL, an analytics event, or a model payload.

A phase is done when its gate task passes and the phase issue closes.

## Verification

A phase is verified after all its tasks are done.

Inputs: the phase's tasks, `.contracts/`, the acceptance criteria those issues name, the phase's
Specification Slice, the quality bar in `nfr.md`, the nearest `AGENTS.md` for each area the phase
touched, and the commands in this file.

1. Build the deliverable the way it ships and boot it. A green suite is not proof it runs.
2. Run the full suite, not the slice.
3. Write the integration and acceptance tests the criteria require. Unit tests belong to the
   implementers; do not duplicate them. Browser flows are walked in the built, booted application
   through Browse MCP, not a checked-in runner (ADR-008).
4. Verify behaviour against the criteria and contracts.
5. Verify screen completeness: every declared screen state — empty, loading, error, submitting,
   success, withheld, overdue, suppressed — is implemented and functional rather than stubbed, and the
   public record renders its primary content with scripting disabled.
6. **Verify appearance.** Render every declared screen and state at every declared device class, in
   both locales, through Browse MCP, and judge each against the screen's declared visual focus, the UI
   area's composition and craft rules, and the design direction `branding.md` states. Report what reads
   wrong — hierarchy, spacing, type, colour, depth, overflow, or a missing state treatment — naming the
   screen and state.
7. Verify telemetry: every declared `EVT-###` fires with a schema-valid payload, and no event carries a
   name, telephone number, ward description, or free text.
8. Verify quantitative NFRs: password and one-time-code standards, session TTLs, rate limits, latency
   budgets, the read-path page-weight cap, availability, RTO and RPO.
9. When a phase changes model-backed behaviour, run the labelled set against the pinned model, compute
   the metric, compare it to `NFR-050` to `NFR-053`, and report the metric, sample size, pass rate and
   failing cases. Never tune a set or threshold to make a run pass.
10. Treat placeholders, stubs, `TODO`s and "just for now" shortcuts as Definition-of-Done failures.
11. Report each failure with file and line, expected versus actual. Never fix it in the verifier.

Write only test files and test configuration; feature code is read-only. Behaviour is verified by
tests; appearance and browser flows are verified in the live application through Browse MCP, judged
against the stated criteria, not taste.

## Git and GitHub

- `main` is protected. Work on a short-lived branch and open a PR.
- Branch naming: `<class>/<issue-number>-<slug>`, where `<class>` is `implement`, `fix`, `refactor`,
  `verify`, `spec`, `asset`, or `chore`, and `<slug>` is a short kebab-case description or spec anchor.
- Conventional Commits. Commits link the specification and the issue, for example
  `Implements: FEAT-001` and `Fixes #12`.
- Commit only the paths the issue owns. Never `git add -A`.
- A PR carries the issue number, the `C-###` it conforms to, the checks run, and the rendered screens
  reviewed with their device classes and locales.
- A phase issue closes only after its gate task passes.
- Sub-issues and dependencies need GitHub CLI 2.94.0 or newer.
- **Submodule rule:** a specification change is committed and pushed in
  `oyo-digital-parliament-docs` first. The pointer bump here is a separate PR:
  `git submodule update --remote docs`, then commit the updated `docs` gitlink.

## Decisions

`.decisions/ADR-###-<slug>.md`, one decision per file, append-only. A decision records the choice, the
reason and the consequences. Supersede a decision with a new file; never rewrite an accepted one.

## Commands

| Scope | Command | Purpose |
|---|---|---|
| Root | `pnpm install` | Install the workspace with the pinned lockfile |
| Root | `node scripts/dev/services.mjs up` | Start PostgreSQL, Redis, object storage and the SMS sink |
| Root | `pnpm dev` | Run the web app and worker against local services |
| Root | `pnpm build` | Build the deployable application and worker |
| Root | `pnpm start` | Boot the built application |
| Root | `pnpm lint` | Lint every area |
| Root | `pnpm typecheck` | Type-check every area |
| Root | `pnpm test` | Unit and integration tests |
| Any | Browse MCP (`tools.browse.*`) | Drive the built application: navigate, snapshot, screenshot, click, fill, inspect console and network |
| Root | `pnpm test:load` | k6 load profiles against the NFR budgets |
| Root | `pnpm test:integration` | Adapter, repository and migration suites |
| Root | `pnpm db:generate` | Generate a migration from the schema |
| Root | `pnpm db:check` | Verify the migration journal and schema drift |
| Root | `pnpm db:migrate` | Apply migrations |
| Root | `pnpm db:seed` | Apply deterministic seeds |
| Root | `pnpm eval` | Run the inference evaluation harness |
| `apps/web` | `pnpm --filter @odp/web lint` | Lint the web area; `typecheck`, `test` and `build` follow the same form |
| `packages/domain` | `pnpm --filter @odp/domain test` | Test the domain area; `typecheck` and `lint` follow the same form |
| `packages/db` | `pnpm --filter @odp/db db:generate` | Generate a migration inside the data area |
| `packages/ui` | `pnpm --filter @odp/ui test` | Test the UI area; `typecheck` and `lint` follow the same form |
| `packages/inference` | `pnpm --filter @odp/inference eval` | Run the inference harness |
| `packages/platform` | `pnpm --filter @odp/platform test` | Test the platform area |
| `services/worker` | `pnpm --filter @odp/worker test` | Test the worker area; `start` follows the same form |
| Scaffold | `node "C:\Users\khidi\.agents\skills\vanguard-scaffold\scripts\scaffold.mjs" check --strict` | Verify the repository scaffolding |

## Browser verification (Browse MCP)

Browser and accessibility verification is agent work, not a CI job (ADR-008).

1. `pnpm build`, then `pnpm start` against the disposable stack; wait for `/readyz`.
2. Open a tab with `tools.browse.navigate` and an `allowedOrigins` entry for the local origin.
3. For each flow in `user-flow.md`: `snapshot` to read the accessibility tree, `click`/`fill` to act,
   `screenshot` to look, and `console` / `network` to catch a failed request or a runtime error.
4. Render every declared screen state at mobile, tablet and desktop, in en-NG and yo-NG, and inspect
   the first server response with scripting disabled for the public record.
5. Fix what reads wrong and look again. Record the flows, screens, states, device classes, locales
   and screenshots in the pull request, then close the tabs.

Never treat a green build or a passing unit suite as proof that a screen reads right.

## Boundaries

- Never write under `docs/` from an implementation task. A missing answer is a doc gap.
- Never quote private specification text or personal data into a public issue, PR, commit or comment.
- Never log or commit secrets, tokens, or unmasked identity.
- Never place a member's real name, telephone number, member identifier, ward description or free text
  in a log, a cache key, a URL, an analytics event, or an outbound model payload.
- Never produce a member register by ward, for any role, in any export, or through any query.
- Never make model output authoritative.
- Never publish a commitment, ledger entry, report card, ward figure, or takedown without the required
  human confirmation; never silently edit a published figure — publish a correction.
- Never delete the public record to resolve a dispute.
- Never tune a test, threshold, or evaluation set to make a run pass.
- Never add a markdown document where inline documentation is enough.
- In durable code comments and tests, cite the permanent anchors the map defines. Commits and PRs link
  the specification and the issue.
