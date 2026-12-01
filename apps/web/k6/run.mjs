/**
 * The load harness `pnpm test:load` runs.
 *
 * It probes for k6, runs each HTTP profile against `ODP_LOAD_BASE_URL` (default
 * `http://localhost:3000`), and exits non-zero on the first breached budget. k6's own thresholds fail
 * the process, so no threshold is restated here.
 *
 * NFR-005, NFR-006 and NFR-007 are server-action writes with no HTTP route. They are deliberately not
 * faked through a private action endpoint: measure them through Browse MCP against the built
 * application and report the result. A missing measurement is a blocker, never a pass.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const baseUrl = process.env.ODP_LOAD_BASE_URL ?? 'http://localhost:3000';

const probe = spawnSync('k6', ['version'], { encoding: 'utf8' });
if (probe.error !== undefined || probe.status !== 0) {
  console.error(
    'k6 is required to run the load profiles. Install it (https://k6.io/docs/get-started/installation/) and re-run `pnpm test:load`.',
  );
  process.exit(1);
}

for (const profile of ['record-home.js', 'ledger.js', 'search.js']) {
  console.log(`\n== ${profile} against ${baseUrl}`);
  const result = spawnSync('k6', ['run', '-e', `BASE_URL=${baseUrl}`, join(here, profile)], {
    stdio: 'inherit',
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log(
  '\nNFR-005 (submission publish), NFR-006 (backing write) and NFR-007 (decision publish) are server-action writes with no HTTP route. This harness cannot exercise them; measure them through Browse MCP and report the result.',
);
