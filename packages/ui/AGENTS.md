# packages/ui

The design system for both surfaces of the deployable: the public record and the `/admin` console. It
owns the token layer transcribed from the specification, the primitives, the shared record components,
and the accessibility utilities that every screen composes.

This file is authoritative for work in this directory and its subdirectories. Root `AGENTS.md` is the
coordinator's manual: read it for repository-wide workflow, dispatch, and verification gates.

## Scope

This package owns the token layer transcribed from `docs/OyoDigitalParliament/branding.md`, the
primitives, the shared record components named in `docs/OyoDigitalParliament/screens.md`, and the
accessibility utilities. Presentation is defined once here: a status label, a focus ring, a decision
reason block or a record header is written once and consumed everywhere, so the record cannot read as
two different products on two screens. A primitive without a composed state, or a component that
reimplements composition this package already owns, is a defect.

It is presentation only. It fetches and caches nothing, calls no server action or route handler, reads
no cookie or session, applies no domain rule, formats no locale-sensitive value, authors no copy and
generates no asset. Views pass typed, already-resolved props; the package renders them and nothing
else.

Read before composing:

- `docs/OyoDigitalParliament/branding.md` for design character, palette, type, spacing, sizing,
  shadows, component tokens, and the accessibility and asset-style rules.
- `docs/OyoDigitalParliament/screens.md` and the screen file it lists for the screen the change
  serves, for the declared visual focus, components, states and device classes.
- `docs/OyoDigitalParliament/nfr.md` for the accessibility target and the read-path page-weight cap.
- `.contracts/` for the frozen shape of anything a component renders.
- `.assets/ASSETS.md` for the slot behind every mark, glyph, marker, icon and font.

The accessibility target and the page-weight cap bind at component level: a component that misses
either is not done.

The issue's `Own` paths are binding; everything outside `Own` is read-only.

## Structure

```text
packages/ui/
  AGENTS.md                     this manual
  package.json                  the manifest: dependencies, scripts, export paths
  tsconfig.json                 the package's compiler options
  vitest.config.ts              jsdom, one pool per worker, the shared setup
  tailwind.preset.ts            generated: the scales mapped onto the custom properties
  src/
    index.ts                    the barrel, and the package's only public surface
    tokens/
      source.ts                 the only transcription of branding.md into code
      render.ts                 pure renderers for the three generated artifacts
      generate.ts               CLI: regenerate the artifacts from source.ts
      fs.ts                     narrow filesystem access for the generator and its test
      source.test.ts            source invariants and generated-artifact drift snapshot
    styles/
      theme.css                 generated custom properties, both columns and role mappings
      fonts.css                 generated @font-face for the two font slots
    primitives/
      focus-ring.ts             the shared focus treatment
      button/                   one folder per component: component, unions, test
      disclosure/
      field-error/
      field-label/
      notice/
      text-input/
    records/
      record-header/
      record-footer/
      commitment-row/
      decision-reason-block/
      sign-in-prompt/
      status-label/
    test/
      setup.ts                  DOM matchers, cleanup between tests, fixture language
      a11y.ts                   the shared accessibility check over a rendered fixture
```

**Manifest and barrel.** `package.json` is the package's only manifest and owns dependencies, scripts
and export paths. Consumers import from the root barrel at `src/index.ts`. A deep import across the
package boundary is a defect, because it lets a screen depend on a file that may move or disappear. Every
export carries its prop and state types.

**Token source.** `src/tokens/source.ts` transcribes `branding.md` once: every colour family in both its
light and dark columns, the type scale with its device values and weights, spacing, sizing, radii,
shadows, focus treatment and motion. It is the only file in this package permitted to hold a literal
colour, pixel value, shadow or duration. A value the branding document does not define is a
specification gap: mark it with a `GAP:` note at the value it affects and report it. Never fill the gap
with a local decision.

**Generated artifacts.** `src/styles/theme.css`, `src/styles/fonts.css` and `tailwind.preset.ts` are
rendered from that source by `src/tokens/generate.ts`. They are build artifacts: regenerate them with
`node src/tokens/generate.ts` from `packages/ui`, never hand-edit them, and commit them. The drift
snapshot in `source.test.ts` fails when an artifact and its source disagree. A branding change arrives
through the specification first, then through the source, then through regeneration.

**Theme contract.** `theme.css` exposes namespaced custom properties and the structural role mappings,
with the light column at the root and the dark column selected by preference and overridable with a
theme attribute on the root element. The preset maps the scales onto those properties so a component
never needs an arbitrary value.
A component names a role property where the branding document defines one (`surface`, `surface-secondary`,
`text-primary`, `text-secondary`, `border`) and a family shade only where a component-token row names
that shade.

**Primitives.** `src/primitives/` holds one folder per component: the component, its variant and size
unions, and its test. Primitives know nothing about submissions, wards, decisions, sessions or roles.
They take semantic props, render accessible markup and style themselves only through the token layer.
Every variant union is exhaustive, so an unknown value fails the typecheck instead of falling through to
a default.

The field primitives — label, error and text input — own label binding, the hint and error elements,
the required and optional markers, and the pending, disabled and read-only presentation of a control.
The control's association to its label and error is explicit and testable. Validation rules, messages
and permitted values arrive from the caller; the package owns neither the rule nor the sentence.

**Record components.** `src/records/` holds the shared components the screens declare. They compose
primitives and receive already-resolved slot props, because the caller owns the copy and the data. They
never fetch, never decide what a role may see, never truncate a reason or hide the full reason behind a
disclosure, and never render a status without its word. The status label takes the caller's translated
word plus a status key; the key selects the marker and tone from the branding mapping and never chooses
the text.

**Accessibility utilities.** The focus treatment, visually hidden text, the live-region announcer for
polite and assertive outcomes, reduced-motion handling and the contrast-checked token pairings belong
in this package. Components consume them rather than reimplementing focus, announcement or hiding
behaviour.

**Asset bindings.** A component that renders a mark, pillar glyph, interface icon, status marker or font
binds it to the slot in `.assets/ASSETS.md` and never draws its own copy. Nothing here redraws,
recolours, crops, traces, inlines or vendors a second copy of a slot file. A missing slot is reported,
not substituted; a pillar never borrows another pillar's glyph.

**Tests.** Tests sit beside the file they cover and are named for it, such as `Button.test.tsx` beside
`Button.tsx`. `src/test/setup.ts` is the single setup file; `src/test/a11y.ts` is the shared check that
runs the accessibility rule set over a rendered fixture in a chosen token family and locale. Each test
renders every state the component declares, asserts the accessible name or role rather than a class
name, and runs the accessibility check in both token families and both launch locales.

**Placement.** A component belongs in this package when two or more screens use it, or when it carries
brand, status, asset or accessibility behaviour that must not drift. A single-use composition stays in
its route. A new primitive goes to `src/primitives/`, a new shared record component to `src/records/`,
and either is exported from the barrel with its test beside it.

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

- **Token and theme fidelity.** Every colour, type, spacing, sizing, radius, shadow, focus and motion
  value reaches a component as a generated token. No literal colour, pixel font size, shadow string,
  arbitrary utility value or invented breakpoint appears in a component, the preset or a test fixture.
  A value the branding document does not carry is a specification gap to report, never a constant
  declared at the call site.
- **Composition and screen focus.** Read the screen file's declared visual focus and device classes
  before composing. The declared focus owns the first view on every declared class; every other element
  is quieter. The Components table is a requirement list, not a layout: rendering its rows in order is
  not the screen. Mobile is the base composition and the larger classes override it, never the reverse.
- **Design direction and craft.** Read the design character and the asset-style direction the
  specification map names before styling, and take the qualities they ask for while refusing the ones
  they rule out. One dominant element per view; space and type from the scales; token elevation rather
  than drawn shadows; fewer borders; no element stretched to fill. One primary action per screen, and a
  destructive action stays secondary until its confirmation step. Compose for the text expansion the
  launch locales require: no fixed width that clips a translated label or breaks a word mid-way.
- **Every state is composed.** The States table in the screen file is the list of states this package
  must render, per scope. Loading, empty, loaded, error, partial, offline, suppressed, withheld,
  overdue, submitting, pending, disabled, read-only and signed-out each get a designed treatment: a
  skeleton where content belongs, the reason as text, a retry where the state declares one. A bare
  message, a blank region, or a state guessed from an absent prop is a defect. A primitive without its
  loading, disabled or invalid state is a defect.
- **Platform craft and accessibility.** Reach for the native element before ARIA: a button for an
  action, an anchor for a navigation, a disclosure for a menu, a labelled input for a field. Every
  control carries an accessible name; hints and errors are associated with the control they describe;
  touch targets meet the branding minimum for the touch classes and the desktop minimum with spacing;
  the focus ring is visible with its offset and is never removed without an equivalent; a modal traps
  focus and returns it to its trigger; an asynchronous outcome announces through the shared live-region
  utility; both token families are contrast-checked; reduced-motion preference is respected. State is
  word first, shape second, colour third: a status, outcome, error or disabled control never depends on
  a tint and never drops its word. Automated checks are the floor, not the proof.
- **Navigation and lifecycle.** Follow the navigation map in
  `docs/OyoDigitalParliament/screens.md`: a drill-down pushes a destination, a tab switch selects within
  the screen, a return to the landing view resets transient state, and a modal or bottom sheet is
  dismissed by the scope that opened it. A component renders meaningful, navigable markup with scripting
  disabled; a client boundary is added only for transient state, focus management or gesture, sits at
  the smallest leaf that needs it, and never wraps a page, a list or a record block. Remove listeners,
  observers and timers on unmount.
- **Look at the rendered result.** Run the application, drive it through Browse MCP, and view every
  declared state of every screen that composes a changed component, at each declared device class, in
  both locales, with Yoruba-length copy and a long submitted body. Judge hierarchy, spacing, type,
  contrast, depth, overflow and whether the declared focus owns the first view. Fix what reads weak and
  look again. A green build and a passing suite are the floor, not the bar.
- **Presentation only; props are already resolved.** No fetch, server action, route handler, cookie or
  session read, cache, database client, clock or identifier generation, and no import from the domain,
  data or inference packages. The caller passes resolved data, permitted values and the role decision;
  the package never decides what a role may see, never derives a published figure, and never renders a
  personal detail it selected itself. A permission check, a derived status or a formatted value inside
  this package is a defect.
- **No copy, no formatting.** Every visible string arrives as a prop from the externalised message
  catalogue, already translated. The package concatenates no sentence, pluralises nothing, and formats
  no date, number, currency or list; no locale API appears in shipped source. Props are explicit and
  `any` is banned. A component that can be empty, loading, errored, submitting or disabled exposes each
  as a prop instead of guessing from its input.
- **Assets come from the ledger.** Every rendered mark, pillar glyph, interface icon, status marker and
  font resolves to a slot row in `.assets/ASSETS.md`. Nothing is redrawn, recoloured, cropped, traced,
  inlined or vendored as a second copy, and a missing slot is reported rather than substituted. A
  pillar glyph is never used as a generic interface icon, and no pillar borrows another's glyph.

## Checks

Run these from `packages/ui` before handing work back. All three gates exist as package scripts and run
in CI.

- `pnpm --filter @odp/ui typecheck` — strict TypeScript with no `any`, no suppression comment left in
  shipped source, and exhaustive handling of every variant and state union.
- `pnpm --filter @odp/ui lint` — zero warnings, with the import boundaries enforced.
- `pnpm --filter @odp/ui test` — every exported component and helper covered, with one case per
  declared state and per status key.

Then the audits below, each of which is a gate rather than a review note:

- **Token drift.** Run `node src/tokens/generate.ts`, then confirm the three generated artifacts are
  unchanged. Any diff means the source and the committed output disagree.
- **Token audit.** A scan of `src/` and of every class string finds no literal colour, no raw font-size
  pixel, no arbitrary utility value, and no hand-written shadow or duration outside
  `src/tokens/source.ts`.
- **Accessibility.** The shared check runs over every state fixture in both token families and both
  launch locales with zero violations. A manual pass through Browse MCP covers the rendered component
  in its screens: focus order, the ring, the dialog focus trap and return, live-region announcement,
  and contrast in both token families. Where a chart is added, every value is text in the DOM, every
  series carries its marker, and nothing is hover-only or colour-only.
- **Server render.** Every component renders through the server path with no client JavaScript. A new
  client boundary is named and justified in the pull request and carries its cleanup.
- **Copy and format audit.** No visible string literal in shipped source, no locale API, no
  template-literal sentence assembly.
- **Boundary audit.** No framework server import, no `fetch`, server action, cookie read, database
  client, or import from the domain, data or inference packages anywhere in the package.
- **Asset audit.** Every rendered mark, pillar glyph, interface icon, status marker and font resolves to
  a slot in `.assets/ASSETS.md`; no second copy, redraw, recolour or glyph substitution exists here.
- **Weight.** The production build reports this package's shipped CSS and JavaScript plus the fonts and
  icons it binds, and the public record's total stays inside the read-path cap in `nfr.md`.

## Definition of Done

- All unit tests in this directory pass.
- Checks run cleanly with no unresolved stubs or TODOs.
- Every declared state was rendered and viewed at each declared device class; the screen's declared focus owns the first view; the result reads the design direction the map names.
- Every state the component declares is implemented and reachable by keyboard, in both token families
  and both locales; no state is inferred from an absent prop.
- Tokens were regenerated from `src/tokens/source.ts`; the generated artifacts were not hand-edited;
  both columns resolve and the role mappings hold.
- No literal design value, visible copy, locale formatting, network call, domain import or second asset
  copy was introduced.
- The barrel exports the component, its prop types and its state types; no consuming route needs a deep
  import.
- Every contract the change renders conforms to its frozen file in `.contracts/`, and every asset
  resolves to a slot in `.assets/ASSETS.md`.
- Only paths under `packages/ui` were touched, and the pull request links the issue and the
  specification anchor.

## Report

- Report the issue number, the files changed, and the commands run with their results.
- Report every specification gap or contract mismatch found, with the file and the value or shape it
  affects; do not resolve it in code.
- Report the screens, states, device classes and locales reviewed, and anything that read weak and was
  fixed.
