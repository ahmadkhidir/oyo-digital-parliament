# Oyo Digital Parliament

**Your ward, on the record.**

A youth civic platform for Oyo State. Residents aged 18 to 35 table ward-level proposals, the campaign
answers each one with a costed and dated commitment or a published reason for declining, and every
commitment is tracked in the open until it is delivered, dropped, or handed over.

This repository is the application: one Next.js deployable for the public record and the role-scoped
`/admin` console, with the domain, data, design system, inference gateway and scheduled worker beside it.

## Start here

| If you are… | Read |
|---|---|
| A coding agent or engineer | [`AGENTS.md`](AGENTS.md) — the coordinator manual, then the nearest area `AGENTS.md` |
| Looking for the product definition | [`docs/OyoDigitalParliament/overview.md`](docs/OyoDigitalParliament/overview.md) |
| Implementing an interface | [`.contracts/README.md`](.contracts/README.md) — one file per interface, `C-001` onward |
| Working on visuals | [`.assets/ASSETS.md`](.assets/ASSETS.md) — the slot ledger, `A-001` onward |
| Reviewing a technical choice | [`.decisions/`](.decisions/) — append-only ADRs |
| Planning the build | [`docs/OyoDigitalParliament/roadmap.md`](docs/OyoDigitalParliament/roadmap.md) |

## Repository layout

```text
apps/web/               Next.js application: public record + role-scoped /admin console
packages/domain/        Business rules and use-case orchestration (framework-agnostic)
packages/db/            PostgreSQL schema, migrations, repositories, full-text search
packages/ui/            Design tokens, primitives and shared record components
packages/inference/     Inference gateway, de-identification, evaluation harness
packages/platform/      Configuration, SMS, object storage, Redis, clock and identifiers
services/worker/        Scheduled obligations: overdue check, report cards, handover
infra/                  Local environment contract for the Compose stack
scripts/                CI, local-service and boot-verification tooling
.contracts/             Frozen interfaces, one file per C-###, plus generated entity schemas
.assets/                Visual asset ledger and source files
docs/                   Specification, mounted as a git submodule
```

## Specification submodule

The specification is its own repository and is mounted at `docs/` as a submodule. The application
repository is public; the specification repository is private and access-controlled, because it
contains campaign strategy, regulatory analysis and unpublished positioning. Cloning with
`--recurse-submodules` therefore requires access to `oyo-digital-parliament-docs`. Without that access,
clone the application code only; no runtime path depends on the specification being present.

```bash
git clone --recurse-submodules https://github.com/ahmadkhidir/oyo-digital-parliament.git
cd oyo-digital-parliament
```

For an existing clone:

```bash
git submodule update --init --recursive
```

Specification changes are committed in `oyo-digital-parliament-docs` first; the pointer bump is a
separate PR here. Never edit `docs/` from an implementation task.

## Local development

```bash
pnpm install
node scripts/dev/services.mjs up   # PostgreSQL, Redis, object storage, SMS sink
pnpm db:migrate                    # apply migrations
pnpm db:seed                       # wards, rules, the first staff accounts, flags off
pnpm dev                           # web application on :3000 and worker on :3001
```

The services stack is disposable and loopback-only. One-time codes are written to the local SMS sink;
read the latest with `node scripts/dev/services.mjs logs sms`. Stop it with
`node scripts/dev/services.mjs down`.

The full command table, per-area commands and the verification rules live in [`AGENTS.md`](AGENTS.md).

## Status

Phases 0 and 1 are complete. Phase 2 (The Record Opens) is implemented and under its gate: submissions,
backing, decisions, the commitment register, the public ledger and the record reads, with the rendered
screen and concurrency budgets still being corrected. The roadmap, not this paragraph, is the authority
on phase state.

## Launch gates

Public launch is gated on the Nigeria Data Protection Commission registration where the threshold is met,
a named external reviewer for moderation decisions, and a named legal reviewer for takedown and
defamation decisions. The model provider must be under a data-processing agreement at a named processing
region before any inference capability is enabled. A custodian or a read-only public archive must be
agreed for the record after polling day.

## Status and disclosure

This is a campaign instrument, disclosed as one. It is not a government body, not INEC, and not a
legislature. It never records political support, party membership, voting intention or donation, and it
is never used for campaign contact, canvassing or persuasion.
