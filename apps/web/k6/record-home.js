/**
 * `NFR-001`: the public record home at 60 concurrent readers.
 *
 * The budget is a paint metric in `nfr.md`; this profile measures the server response at the same
 * concurrency and the page weight the NFR caps, which is the part a load harness can prove. The paint
 * itself is the synthetic check the NFR names.
 */
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, thresholdsFor } from './budgets.js';

export const options = {
  scenarios: {
    record_home: {
      executor: 'constant-vus',
      vus: 60,
      duration: '2m',
    },
  },
  thresholds: thresholdsFor('NFR-001'),
};

export default function () {
  const response = http.get(`${BASE_URL}/`);
  check(response, {
    'record home answered': (r) => r.status === 200,
    'record home under 500 KB': (r) => (r.body?.length ?? 0) < 500 * 1024,
  });
}
