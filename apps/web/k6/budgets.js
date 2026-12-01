/**
 * The load budgets the harness encodes (`nfr.md` Performance & Scalability).
 *
 * Each entry carries the p50/p95/p99 targets and the load assumption the NFR states. `surface` says
 * how the budget can be exercised:
 *
 * - `http` — a public route this harness drives directly.
 * - `server-action` — a form write with no HTTP route; this harness cannot measure it, and it must be
 *   measured through Browse MCP against the built application. Reporting it as unexercised is the
 *   honest result; inventing a route to measure it would be a different product surface.
 */
export const BUDGETS = {
  'NFR-001': {
    surface: 'http',
    p50: 1200,
    p95: 2500,
    p99: 4000,
    load: '60 concurrent readers',
    route: '/',
  },
  'NFR-003': {
    surface: 'http',
    p50: 1500,
    p95: 3000,
    p99: 5000,
    load: '30 concurrent readers over 5,000 ledger entries',
    route: '/api/ledger?limit=50',
  },
  'NFR-005': {
    surface: 'server-action',
    p50: 400,
    p95: 1000,
    p99: 2000,
    load: '40 publishes per minute at peak',
    route: 'publishSubmission',
  },
  'NFR-006': {
    surface: 'server-action',
    p50: 200,
    p95: 500,
    p99: 800,
    load: '200 backings per minute after a session',
    route: 'backSubmission',
  },
  'NFR-007': {
    surface: 'server-action',
    p50: 400,
    p95: 1000,
    p99: 2000,
    load: '60 decisions per hour',
    route: 'publishDecision',
  },
  'NFR-009': {
    surface: 'http',
    p50: 400,
    p95: 900,
    p99: 1500,
    load: '20 queries per minute, three times the peak',
    route: '/api/search?q=borehole',
  },
};

/** The thresholds one k6 profile enforces for a budget. */
export function thresholdsFor(id) {
  const budget = BUDGETS[id];
  if (budget === undefined) throw new Error(`no budget is defined for ${id}`);
  return {
    http_req_duration: [
      `p(50)<${budget.p50}`,
      `p(95)<${budget.p95}`,
      `p(99)<${budget.p99}`,
    ],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  };
}

/** The base URL the suite drives, with the local boot as the default. */
export const BASE_URL = __ENV.BASE_URL ?? 'http://localhost:3000';
