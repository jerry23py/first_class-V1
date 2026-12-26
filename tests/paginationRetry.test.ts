import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isTransientFirebaseNetworkError,
  withTransientRetry,
} from '../src/lib/firebaseRetry.ts';

test('isTransientFirebaseNetworkError matches network/token errors and excludes permanent errors', () => {
  assert.equal(
    isTransientFirebaseNetworkError(new Error('Firebase: Error (auth/network-request-failed).')),
    true,
  );
  assert.equal(
    isTransientFirebaseNetworkError({ code: 'unavailable', message: 'Service unavailable' }),
    true,
  );
  assert.equal(
    isTransientFirebaseNetworkError(new Error('TypeError: Failed to fetch')),
    true,
  );
  assert.equal(
    isTransientFirebaseNetworkError(new Error('Failed to get document because the client is offline.')),
    true,
  );

  // Permanent errors MUST NOT retry
  assert.equal(
    isTransientFirebaseNetworkError(new Error('Missing or insufficient permissions.')),
    false,
  );
  assert.equal(
    isTransientFirebaseNetworkError({ code: 'permission-denied', message: 'Permission denied' }),
    false,
  );
  assert.equal(
    isTransientFirebaseNetworkError(new Error('Quota exceeded for quota metric Free daily read units')),
    false,
  );
  assert.equal(
    isTransientFirebaseNetworkError(new Error('The query requires an index.')),
    false,
  );
});

test('withTransientRetry recovers after transient auth/network errors and stops on permanent errors', async () => {
  let attempts = 0;
  const delays: number[] = [];
  const recovered = await withTransientRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error('Firebase: Error (auth/network-request-failed).');
      }
      return 'ok';
    },
    {
      maxRetries: 2,
      baseDelayMs: 10,
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  );
  assert.equal(recovered, 'ok');
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [10, 20]);

  let permAttempts = 0;
  await assert.rejects(
    withTransientRetry(
      async () => {
        permAttempts += 1;
        throw new Error('Missing or insufficient permissions.');
      },
      {
        maxRetries: 2,
        sleep: async () => undefined,
      },
    ),
    /Missing or insufficient permissions/,
  );
  assert.equal(permAttempts, 1);
});
