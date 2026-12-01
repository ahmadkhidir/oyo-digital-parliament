/**
 * `NFR-003`: the public ledger at 30 concurrent readers over 5,000 entries.
 *
 * The read is the contract's `/api/ledger`; the profile asks for the default page so the measured work
 * is the page a reader opens, not a deliberately small slice. Seed the disposable database to 5,000
 * ledger entries before running it.
 */
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, thresholdsFor } from './budgets.js';

export const options = {
  scenarios: {
    public_ledger: {
      executor: 'constant-vus',
      vus: 30,
      duration: '2m',
    },
  },
  thresholds: thresholdsFor('NFR-003'),
};

export default function () {
  const response = http.get(`${BASE_URL}/api/ledger?limit=50`);
  check(response, {
    'ledger answered': (r) => r.status === 200,
    'ledger carries one page': (r) => {
      try {
        const body = JSON.parse(r.body);
        return Array.isArray(body.data?.entries);
      } catch {
        return false;
      }
    },
  });
}
