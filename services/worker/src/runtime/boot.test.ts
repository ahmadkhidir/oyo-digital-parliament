/**
 * The worker's boot contract (`C-083` to `C-088` Auth; `services/worker/AGENTS.md` Structure:
 * `src/main.ts` loads configuration once and a missing value fails the process before any job runs).
 *
 * `WORKER_SECRET` is the secret every scheduled job is authorised by. It is a required,
 * secret-classified setting, so boot must fail by naming the variable and never its value
 * (`NFR-024`); the process must not come up with a degraded authorisation.
 */
import { loadConfig } from '@odp/platform';
import { validEnvironment } from '@odp/platform/testing';
import { describe, expect, it } from 'vitest';

describe('the worker boot configuration', () => {
  it('fails boot when WORKER_SECRET is absent, naming the variable and not a value', () => {
    const withoutSecret: Record<string, string> = { ...validEnvironment() };
    delete withoutSecret['WORKER_SECRET'];
    let thrown: unknown;
    try {
      loadConfig({ env: withoutSecret });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    const message = (thrown as Error).message;
    expect(message).toContain('WORKER_SECRET is not set');
  });

  it('boots with a configured secret and never prints it', () => {
    const config = loadConfig({ env: validEnvironment() });
    expect(config.toJSON()).toHaveProperty('WORKER_SECRET', '[redacted]');
    expect(JSON.stringify(config.toJSON())).not.toContain('test-worker-secret');
  });
});
