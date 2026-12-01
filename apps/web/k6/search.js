/**
 * `NFR-009`: in-product search at three times the stated peak (60 queries a minute).
 *
 * The public search route is the same one the record home and the register call; the profile measures
 * the server response, not the browser's render.
 */
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, thresholdsFor } from './budgets.js';

export const options = {
  scenarios: {
    search: {
      executor: 'constant-arrival-rate',
      rate: 1,
      timeUnit: '1s',
      duration: '2m',
      preAllocatedVUs: 5,
      maxVUs: 20,
    },
  },
  thresholds: thresholdsFor('NFR-009'),
};

export default function () {
  const response = http.get(`${BASE_URL}/api/search?q=borehole`);
  check(response, {
    'search answered': (r) => r.status === 200,
  });
}
