# apps/web

This file is authoritative for work in this directory and its subdirectories. Root `AGENTS.md` is the
coordinator's manual: read it for repository-wide workflow, dispatch, and verification gates. This area
is the single deployable: one App Router application serving the public record and the role-scoped
`/admin` console from one release. Its manifest is `apps/web/package.json`; dependencies, scripts and
versions live there and nowhere else.

## Scope

Routing, Server and Client Components, server actions, route handlers, session and role enforcement,
request validation, cache tags and invalidation, internationalisation, progressive enhancement,
accessible composition, telemetry dispatch and the rendered appearance of every screen in
`docs/OyoDigitalParliament/screens.md` and `docs/OyoDigitalParliament/screens/`.

This area composes screens; it does not define the product. Business invariants and use cases belong to
`packages/domain`, schema, migrations and queries to `packages/db`, design values, primitives and shared
record components to `packages/ui`, model calls to `packages/inference`, and scheduled obligations to
`services/worker`. The issue's `Own` paths are binding; everything outside `Own` is read-only.

## Structure

```text
apps/web/
  app/
    layout.tsx          document shell: language, skip link, the one main landmark
    (record)/           public record and the member's own surface
    (entry)/            registration, its confirmation and sign-in, under the minimal header
    (admin)/staff/      staff sign-in and second factor, before any console
    (admin)/admin/      staff console, under the guarded staff shell
    api/                one route.ts per route-handler contract
    healthz/ readyz/    operational probes the contract names
  components/           UI composed by more than one route group
  lib/                  session, staff session, identity ports, HTTP envelope, telemetry, i18n, logging
  messages/             en-NG and yo-NG catalogues, typed to one shape
  styles/               stylesheet entry and the token bridge to packages/ui
  test/                 shared test setup and doubles
  scripts/              asset sync and standalone assembly, run by the manifest hooks
  public/               generated at dev and build time from .assets/, never edited
```

The area-root `proxy.ts` is the member-session redirect: it checks that a cookie is present and sends a
visitor to sign in with the place they came from. It is a convenience for the reader and never the
authorisation — every page and action on a guarded path resolves the session itself.

- **Route group.** A group is the shell a screen runs inside, chosen by the header and footer its screen
  file declares. The group layout owns the shell where it exists; a segment that predates the group
  layout composes the same shared header and footer in its own `layout.tsx` and never invents a second
  masthead. The console group resolves the staff session, role and second factor before any child
  renders; its pages and actions re-check the same facts rather than trusting the layout.
- **Segment.** `page.tsx` names the screen file it implements in its module docstring and cites the
  contracts it reads and writes. `_shared/` holds the composed screen, `_lib/` holds the read and view
  seam — the port bundle built once per process, the view model, the outcome mapping. `actions.ts` sits
  in the folder of the component that renders the form: one exported action per contract entry, never a
  catch-all actions module.
- **Shared component.** Keep a composition in the segment's `_shared/` while one route uses it; move it
  to `components/` when a second route group needs it. A component `screens.md` names as shared is
  composed from `packages/ui` where it exists there; one this area owns lives in `components/` and is
  never copied between groups.
- **Route boundary.** Add `loading.tsx`, `error.tsx` or `not-found.tsx` only for a fetch-level state the
  framework can distinguish. A state a datum decides — partial, suppressed, withheld, overdue, thread
  locked — stays in the page. A public record never wraps its primary content in a boundary that only
  scripting reveals; the record is complete in the first response.
- **Route handler.** One `route.ts` under `app/api/` at the path its contract names: parse, authorise,
  validate, call the domain use case, return the shared envelope. No rendering and no business rule. A
  Server Component resolves its read through the segment's `_lib/` seam; it never calls this app's own
  `/api` endpoint over HTTP.
- **Screen asset.** Every mark, glyph, status marker and font is a slot in `.assets/ASSETS.md`, served
  from the generated `public/` copy. Bind the slot the ledger records, once, in the shared component
  that renders it; never add a second copy or a file the ledger does not name.
- **Test.** Unit and component tests sit beside the module as `*.test.ts` or `*.test.tsx`. Browser
  flows, rendered-screen reviews and accessibility passes are walked in the built, booted application
  through Browse MCP (`tools.browse.*`), one walk per flow in
  `docs/OyoDigitalParliament/user-flow.md`. There is no checked-in browser runner (ADR-008); a test
  name cites the screen file and the contract entry it exercises.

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
- Packages and dependencies belong strictly in this area's manifest (package.json), never in `AGENTS.md`.
- If blocked, state the assumption or ask for clarification before proceeding.
- When a fact resists you, verify it with evidence before falling back on recall.
- User-facing copy reads as human-written.

## Discipline

- **Token and theme fidelity.** Every colour, spacing, type size, radius, shadow and motion value reaches
  a class through the generated theme in `packages/ui`. A screen composes the semantic roles and the
  shared focus treatment; it never carries a hex or functional colour, an arbitrary value, a raw pixel
  size or a hand-written shadow. A token the design document does not define is reported to
  `packages/ui`, never inlined. `styles/globals.css` is the only stylesheet entry: it imports the
  generated theme and fonts and registers the design-system source so its classes are emitted. The
  document shell may restate a token in browser metadata that cannot read a custom property, and that
  restatement stays in the shell alone.
- **Composition and screen focus.** The screen file states requirements, not a layout. Read its
  components, states, entry and exit points, visual focus and device classes, then compose the
  arrangement, hierarchy, spacing, type and colour so the declared focus owns the first view and every
  other element is quieter. A stack of the Components table in order is not the screen; composition is
  the implementer's work. Add a component the screen omits only to make it complete, and report the
  addition.
- **Design direction and craft.** Read the Design Character in
  `docs/OyoDigitalParliament/branding.md` before composing, take the qualities it asks for, and refuse
  the ones it rules out. One dominant element; space and type from the scales; shade tokens and token
  elevation for depth; fewer borders; no element stretched to fill a row; no ornament that does not
  carry meaning. Motion appears only to confirm that a write was accepted and respects reduced motion.
- **Every state is composed.** The States table in the screen's own file is the checklist: empty,
  loading, success, validation, submitting, offline, error, partial, suppressed, withheld, overdue and
  any other state it declares each get a designed treatment, not a bare sentence appended to the happy
  path. No state is reachable only with scripting, and no state is a stub. The test doubles and
  fixtures reproduce every listed condition.
- **Platform craft and accessibility.** Compose the design-system primitives and their focus, label,
  error-association and announcement behaviour before drawing a control by hand. Every input has a
  label; every asynchronous outcome announces in a live region; focus is visible and returns to the
  control that opened a dialog or sheet; touch targets meet the minimum the branding document sets;
  status carries its word first, its marker second and its colour third; the page holds at 200 percent
  zoom and with Yoruba-length copy. The accessibility-tree snapshot and the keyboard pass through
  Browse MCP are the floor; the screen-reader pass is the proof.
- **Navigation and lifecycle.** Follow the Navigation Map in `docs/OyoDigitalParliament/screens.md` and
  the flows in `docs/OyoDigitalParliament/user-flow.md`: a drill-down pushes, a switch between record
  destinations replaces the current entry, a return to the record home resets, and a modal or sheet is
  dismissed by the scope that opened it with focus returned. A client boundary is the smallest leaf
  that carries the interaction, never a page, a list or a record block, and it clears its listeners,
  timers and in-flight requests on unmount.
- **Look at the rendered result.** Run the built application and walk it through Browse MCP: open each
  declared state at every declared device class, in both launch locales, and take a screenshot. Read
  the accessibility tree with a snapshot, inspect the console and the network, and check the first
  server response for the record's primary content with scripting disabled. Fix what reads weak —
  hierarchy, spacing, contrast, overflow, a broken layout, a state that looks like an error — and look
  again. A green build and passing tests are the floor, not the bar.
- **Server first; scripting earns its place.** Render with Server Components until an interaction
  cannot be expressed as a form post or a navigation. A form posts as a plain request, enhances only
  once the base submission works, and a failed enhancement re-renders with the submitted values still
  in the fields. A read that could not answer renders its retry, never a decision without its record.
  A session store failure is an error state, never a signed-out verdict.
- **Every write is the frozen contract entry that owns it.** A mutation is the server action or route
  handler in `.contracts/`, returning the envelope its contract defines — field-level reasons, and the
  rate-limit triple where an answer carries one — with the idempotency key the contract requires.
  Re-validate at the boundary even when the browser validated, and map a field failure onto the control
  that produced it. Never invent an endpoint, query the database inline, call a model, or restate a
  domain rule in a route.
- **Session and role decide access; personal data stays on the server.** Authorise every read and every
  action from the resolved session and role, never from whether a control is rendered. The console is
  unreachable without a staff session and a satisfied second factor, enforced in its layout and again
  in each page and action. A name, telephone number, member identifier, ward description or free text
  never enters a client bundle, a URL, a cache key, a log line or an event payload. The external
  reviewer's surface is composed from data that has no member object to leak, and no query or export
  produces a member register by ward.
- **Cache tags live with the read and are invalidated by the write that changes them.** Tag every
  cached read with the entities and period it renders. The action that publishes or revises a decision,
  removes or restores a comment, withholds or takes down an item, publishes or corrects a report card,
  changes a commitment or resolves a ward invalidates every affected tag from that same action. No
  figure depends on the pre-warm job or a timer to become true; a figure that outlives its source
  renders with its as-at date and never as current. A path-based invalidation names the same set as the
  tags, never a second hand-typed list.
- **Weight is a budget; telemetry is a closed vocabulary.** Keep each public route inside the page-weight
  budget `docs/OyoDigitalParliament/nfr.md` sets: no client library for a decorative effect, and no
  motion beyond the confirmation of a write. Emit events only through the dispatcher in `lib/telemetry`,
  only names and properties the taxonomy in `docs/OyoDigitalParliament/analytics.md` defines, keyed to a
  pseudonymous identifier. A telemetry failure never fails the write that produced the event.
- **Copy is externalised and formatted once.** Every interface string resolves from `messages/` for
  both launch locales, with no concatenated sentence and no visible literal in a component. Dates,
  numbers and currency go through `lib/i18n`; a missing Yoruba key falls back to English without telling
  the reader the page is broken. Copy is written for a resident reading on a mid-range phone, in the
  tone the branding document sets.

## Checks

Run from the repository root; the scripts are declared in `apps/web/package.json`.

- `pnpm --filter @odp/web typecheck` — strict types across `app`, `components`, `lib` and `messages`; an
  untyped contract payload, an unknown locale key or a non-exhaustive state union fails it.
- `pnpm --filter @odp/web lint` — fails on a rendered string literal, a direct database-driver import,
  a suppression comment with no stated reason, and a JSX accessibility violation.
- `pnpm --filter @odp/web test` — unit and component tests, including action validation, view-model
  state mapping, the message-catalogue shape and the rendering of every declared component state.
- `pnpm --filter @odp/web build` — the production build proves the route tree is legal and the
  standalone output assembles: every segment, layout, metadata export and client boundary compiles.
- **Browser verification (Browse MCP).** `pnpm build`, `pnpm start`, then walk every flow in
  `user-flow.md` through `tools.browse.*` with scripting disabled on public reads and enabled on
  writes: navigate, snapshot, click, fill, and read the console and network. This is the check that
  replaces a browser runner (ADR-008). Record the flows, device classes, locales and screenshots
  reviewed in the pull request.
- **Accessibility pass (Browse MCP).** Snapshot the accessibility tree of every route in both launch
  locales, walk focus order and the ring with the keyboard, confirm live-region announcement, and
  inspect contrast in both token families. Automated axe is no longer a CI job; the keyboard,
  screen-reader and contrast pass is the proof (`NFR-044`).

## Definition of Done

- All unit and component tests in this directory pass.
- Checks run cleanly with no unresolved stubs or TODOs.
- Every declared state was rendered and viewed at each declared device class; the screen's declared focus owns the first view; the result reads the design direction the map names.
- Every flow in `docs/OyoDigitalParliament/user-flow.md` was walked in the built application through Browse MCP, in both launch locales, with its screenshots and console result recorded.
- Every state its screen file declares renders and is reachable, in both launch locales, and the public
  record's primary content is complete with scripting disabled.
- Every form round-trips through its server action and preserves submitted values on validation
  failure, write failure and lost connection.
- Every write validates at the boundary, carries the idempotency key its contract requires, and returns
  the envelope that contract defines with field-level reasons.
- Every cached read carries the tags its writes invalidate, and no page serves a pre-publication or
  outlived figure as current.
- The signed-out, signed-in and role-refused paths pass, and every console route proves the second
  factor gate.
- No personal data appears in a bundle, a URL, a cache key, a log or an event.
- Every contract and asset a screen touches resolves to `.contracts/` and `.assets/ASSETS.md`; neither is
  copied into this area.
- Nothing outside the issue's `Own` paths changed, and no dependency was added outside
  `apps/web/package.json`.

## Report

- Report the issue number, the files changed, and the commands run with their results.
- Report the screens and states you rendered, the device classes and locales you viewed them at, what
  read wrong, and what you changed before it read right.
- Report the `C-###` contracts and `A-###` asset slots the work conforms to, and any `doc-gap` or
  `change-request` the work raised.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
