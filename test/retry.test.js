import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db/index.js';
import { setLogSink } from '../src/logger/index.js';

setLogSink(() => {});

function dbError(code) {
  return Object.assign(new Error(code), { code });
}

function poolWithQuery(handler) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    on() {},
    async query() {
      calls += 1;
      return handler(calls);
    },
    async end() {},
  };
}

test('read повторює transient-помилку двічі й повертає результат третьої спроби', async () => {
  const pool = poolWithQuery((call) => {
    if (call < 3) throw dbError('40001');
    return { command: 'SELECT', rowCount: 1, rows: [{ ok: true }] };
  });
  const db = createDb({ pool, retryDelayMs: 1 });
  const result = await db.read('SELECT 1');
  assert.equal(result.rows[0].ok, true);
  assert.equal(pool.calls, 3);
});

test('read після трьох спроб повертає 503-помилку джерела даних', async () => {
  const pool = poolWithQuery(() => {
    throw dbError('ECONNRESET');
  });
  const db = createDb({ pool, retryDelayMs: 1 });
  await assert.rejects(
    () => db.read('SELECT 1'),
    (error) => error.code === 'DATA_SOURCE_UNAVAILABLE' && error.status === 503,
  );
  assert.equal(pool.calls, 3);
});

test('write не повторює ECONNRESET, бо невідомо, чи запис відбувся', async () => {
  const pool = poolWithQuery(() => {
    throw dbError('ECONNRESET');
  });
  const db = createDb({ pool, retryDelayMs: 1 });
  await assert.rejects(() => db.write('UPDATE x SET y = 1'), {
    code: 'DATA_SOURCE_UNAVAILABLE',
  });
  assert.equal(pool.calls, 1);
});

test('write повторює ECONNREFUSED: з’єднання точно не встановлено', async () => {
  const pool = poolWithQuery((call) => {
    if (call === 1) throw dbError('ECONNREFUSED');
    return { command: 'UPDATE', rowCount: 1, rows: [] };
  });
  const db = createDb({ pool, retryDelayMs: 1 });
  const result = await db.write('UPDATE x SET y = 1');
  assert.equal(result.rowCount, 1);
  assert.equal(pool.calls, 2);
});

test('transaction повторює 40001 після rollback і завершує роботу один раз', async () => {
  let begins = 0;
  let commits = 0;
  let rollbacks = 0;
  const client = {
    async query(sql) {
      if (sql === 'BEGIN') {
        begins += 1;
        if (begins === 1) {
          rollbacks += 1;
          throw dbError('40001');
        }
      }
      if (sql === 'COMMIT') commits += 1;
      return { command: sql.split(' ')[0], rowCount: 0, rows: [] };
    },
    release() {},
  };
  const pool = {
    on() {},
    async connect() {
      return client;
    },
    async end() {},
  };
  const db = createDb({ pool, retryDelayMs: 1 });
  const result = await db.transaction(async (tx) => {
    await tx.query('UPDATE x SET y = 1');
    return 'done';
  });
  assert.equal(result, 'done');
  assert.equal(begins, 2);
  assert.equal(commits, 1);
  assert.equal(rollbacks, 1);
});
