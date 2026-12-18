import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../../src/db/index.js';
import { DataSourceUnavailableError } from '../../src/errors/index.js';

// Адаптер збирає ресурси застосунку для бібліотеки; логіка ретраїв тестується в packages/db-resilient.
test('адаптер: після вичерпання спроб кидає DataSourceUnavailableError застосунку (503)', async () => {
  const pool = {
    on: () => {},
    query: async () => {
      throw Object.assign(new Error('x'), { code: 'ECONNRESET' });
    },
    end: async () => {},
  };
  const db = createDb({ pool, retryDelayMs: 1 });
  await assert.rejects(
    () => db.read('SELECT 1'),
    (error) => error instanceof DataSourceUnavailableError && error.status === 503,
  );
});
