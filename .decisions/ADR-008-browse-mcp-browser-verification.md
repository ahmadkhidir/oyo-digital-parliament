# ADR-008: Browser verification runs through Browse MCP, not a checked-in runner

- Status: Accepted
- Date: 2026-11-30

## Context

ADR-001 confirmed Playwright and axe for browser and accessibility testing, and ADR-003 added
`apps/web/playwright.config.ts` so `test:e2e` and `test:a11y` could run. The suite never became the
thing it was meant to be: it installed a second Chromium and a large driver tree for every developer and
CI job, it failed to install cleanly on the working machine, and it still could not judge what the area
manuals now require — whether a screen reads as the design direction `branding.md` states.

The manual work was already moving to an agent driving the user's real browser. Browse MCP opens the
built application with a session, a viewport, a console, a network log and a screenshot, and it exposes
the accessibility tree. That is the same surface a browser flow needs, without a second browser runtime
in the dependency graph.

## Decision

Retire the Playwright and axe runner and make Browse MCP the browser-verification path:

1. **Remove `@playwright/test`, `@axe-core/playwright`, `apps/web/playwright.config.ts` and `apps/web/e2e/`.**
   The root and web manifests lose `test:e2e` and `test:a11y`; the workspace catalog and Turborepo
   pipeline lose their entries.
2. **CI drops the browser and accessibility smoke jobs.** The pipeline keeps install, lint, typecheck,
   unit, build, migration and supply-chain checks. The preflight probe reports only `web_app` and
   `db_schema`.
3. **Browser flows, rendered-screen reviews and accessibility passes are agent work.** An agent builds
   the application, boots it with `pnpm start`, and drives it through `tools.browse.*`: navigate,
   snapshot, screenshot, click, fill, evaluate, and read the console and network. Public reads are
   checked with scripting disabled by reading the first server response; writes are walked with
   scripting enabled.
4. **The area manuals say so.** Root `AGENTS.md`, `apps/web/AGENTS.md` and `packages/ui/AGENTS.md` name
   Browse MCP as the verification surface and require the flows, device classes, locales and screenshots
   to be reported in the pull request.

This supersedes ADR-003 items 4 to 6 and the browser and accessibility columns of ADR-001's stack row.
Unit, component and integration testing stay on Vitest and Testing Library, and load testing stays on
k6.

## Consequences

- The dependency graph loses a browser driver and an axe wrapper from every install; the lockfile and
  supply-chain surface shrink.
- CI no longer proves browser behaviour or accessibility by automation. The gate now depends on an agent
  walking the built application and reporting evidence; a phase gate that skips that walk is incomplete,
  not green.
- `apps/web` no longer carries a browser-test directory, so a contributor looking for a spec file finds
  the flow in `docs/OyoDigitalParliament/user-flow.md` and the review evidence in the pull request.
- Reintroducing an automated browser runner is a new decision, not a configuration change.
