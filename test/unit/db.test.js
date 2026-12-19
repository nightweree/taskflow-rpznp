import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from '../../src/db/index.js';
import { DataSourceUnavailableError } from '../../src/errors/index.js';
import { logLines } from './helpers.js';

const failure = (code, message = code) => Object.assign(new Error(message), { code });

// Фальшивий пул: `script` — масив результатів по черзі (Error → кидається, інше → повертається).
function fakePool(script = []) {
  const state = {
    queries: [],
    released: 0,
    ended: false,
    handlers: {},
    connects: 0,
    clientScript: [],
  };
  const next = (queue) => {
    const step = queue.length > 0 ? queue.shift() : { rows: [] };
    if (step instanceof Error) throw step;
    return step;
  };
  const pool = {
    on: (event, handler) => {
      state.handlers[event] = handler;
    },
    query: async (text, params) => {
      state.queries.push([text, params]);
      return next(script);
    },
    connect: async () => {
      state.connects += 1;
      const connectStep = state.connectScript?.shift();
      if (connectStep instanceof Error) throw connectStep;
      return {
        query: async (text, params) => {
          state.queries.push([text, params]);
          if (text === 'ROLLBACK' && state.rollbackFails) throw new Error('rollback failed');
          return next(state.clientScript);
        },
        release: () => {
          state.released += 1;
        },
      };
    },
    end: async () => {
      state.ended = true;
    },
  };
  return { pool, state };
}

const makeDb = (script, extra = {}) => {
  const { pool, state } = fakePool(script);
  const db = createDb({ databaseUrl: 'ignored', retryDelayMs: 1, pool, ...extra });
  return { db, state };
};

const transientLogs = () => logLines.filter((line) => line.msg === 'db_transient_error');

// ---------- read ----------

test('read: успіх без повторів повертає результат пулу', async () => {
  const { db, state } = makeDb([{ rows: [{ v: 1 }] }]);
  assert.deepEqual(await db.read('SELECT 1', [7]), { rows: [{ v: 1 }] });
  assert.deepEqual(state.queries, [['SELECT 1', [7]]]);
});

for (const code of [
  '40001',
  '40P01',
  '57P01',
  '08000',
  '08001',
  '08003',
  '08006',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
]) {
  test(`read: transient ${code} повторюється до успіху`, async () => {
    const { db, state } = makeDb([failure(code), { rows: ['ok'] }]);
    assert.deepEqual(await db.read('SELECT 1'), { rows: ['ok'] });
    assert.equal(state.queries.length, 2);
  });
}

test('read: нетransient-помилка кидається одразу без повторів і без перетворення', async () => {
  const original = failure('23505', 'duplicate');
  const { db, state } = makeDb([original]);
  await assert.rejects(
    () => db.read('SELECT 1'),
    (error) => error === original,
  );
  assert.equal(state.queries.length, 1);
});

test('read: після 3 спроб → DataSourceUnavailableError (503)', async () => {
  logLines.length = 0;
  const { db, state } = makeDb([
    failure('ECONNRESET'),
    failure('ECONNRESET'),
    failure('ECONNRESET'),
  ]);
  await assert.rejects(
    () => db.read('SELECT 1'),
    (error) => error instanceof DataSourceUnavailableError && error.status === 503,
  );
  assert.equal(state.queries.length, 3);
  assert.deepEqual(
    transientLogs().map((line) => [line.label, line.attempt, line.code]),
    [
      ['read', 1, 'ECONNRESET'],
      ['read', 2, 'ECONNRESET'],
      ['read', 3, 'ECONNRESET'],
    ],
  );
});

test('read: пауза між спробами зростає лінійно (retryDelayMs × спроба)', async () => {
  const realSetTimeout = globalThis.setTimeout;
  const delays = [];
  globalThis.setTimeout = (callback, ms) => {
    delays.push(ms);
    return realSetTimeout(callback, 0);
  };
  try {
    const { db } = makeDb([failure('40001'), failure('40001'), failure('40001')], {
      retryDelayMs: 25,
    });
    await assert.rejects(() => db.read('SELECT 1'), DataSourceUnavailableError);
    assert.deepEqual(delays, [25, 50]);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test('read: логи містять нормалізований SQL, результат і поля помилки', async () => {
  logLines.length = 0;
  const { db } = makeDb([{ command: 'SELECT', rowCount: 1, rows: [{ v: 1 }] }]);
  await db.read('  SELECT\n   1  ');
  const started = logLines.find((line) => line.msg === 'db_query_started');
  assert.equal(started.op, 'read: SELECT 1');
  const result = logLines.find((line) => line.msg === 'db_query_result');
  assert.deepEqual(
    { op: result.op, command: result.command, rowCount: result.rowCount },
    { op: 'read: SELECT 1', command: 'SELECT', rowCount: 1 },
  );

  logLines.length = 0;
  const broken = makeDb([failure('23505', 'duplicate')]);
  await assert.rejects(
    () => broken.db.read('SELECT 1'),
    (error) => error.code === '23505',
  );
  const failed = logLines.find((line) => line.msg === 'db_query_failed');
  assert.deepEqual(
    { op: failed.op, code: failed.code, reason: failed.reason },
    { op: 'read: SELECT 1', code: '23505', reason: 'duplicate' },
  );
});

test('sqlPreview обрізає довгий SQL до 160 символів у лозі', async () => {
  logLines.length = 0;
  const { db } = makeDb([{ command: 'SELECT', rowCount: 1, rows: [] }]);
  const longSql = `SELECT ${'x'.repeat(200)}`;
  await db.read(longSql);
  const started = logLines.find((line) => line.msg === 'db_query_started');
  assert.equal(started.op, `read: ${longSql.slice(0, 160)}`);
  assert.equal(started.op.length, 'read: '.length + 160);
});

test('write: логує нормалізований запит і результат', async () => {
  logLines.length = 0;
  const { db } = makeDb([{ command: 'UPDATE', rowCount: 1 }]);
  await db.write('UPDATE   t\nSET x = 1');
  const started = logLines.find((line) => line.msg === 'db_query_started');
  assert.equal(started.op, 'write: UPDATE t SET x = 1');
  const result = logLines.find((line) => line.msg === 'db_query_result');
  assert.equal(result.op, 'write: UPDATE t SET x = 1');
  assert.equal(result.command, 'UPDATE');
  assert.equal(result.rowCount, 1);
});

test('transaction: логує старт, SQL, commit і параметри помилки', async () => {
  logLines.length = 0;
  const ok = makeDb();
  ok.state.clientScript.push(
    { command: 'BEGIN', rowCount: null, rows: [] },
    { command: 'SELECT', rowCount: 1, rows: [{ v: 1 }] },
    { command: 'COMMIT', rowCount: null, rows: [] },
  );
  await ok.db.transaction(async (tx) => tx.query('  SELECT\n  1 '));
  assert.ok(logLines.some((line) => line.msg === 'db_transaction_started'));
  assert.ok(logLines.some((line) => line.msg === 'db_transaction_committed'));
  const queryStarted = logLines.find((line) => line.msg === 'db_query_started');
  assert.equal(queryStarted.op, 'transaction: SELECT 1');
  assert.ok(logLines.some((line) => line.msg === 'db_query_result' && line.rowCount === 1));

  logLines.length = 0;
  const broken = makeDb();
  await assert.rejects(() =>
    broken.db.transaction(async () => {
      throw failure('23505', 'boom');
    }),
  );
  const failed = logLines.find((line) => line.msg === 'db_transaction_failed');
  assert.deepEqual({ code: failed.code, reason: failed.reason }, { code: '23505', reason: 'boom' });
});

test('read: код береться з errno, якщо code відсутній', async () => {
  const { db, state } = makeDb([
    Object.assign(new Error('x'), { errno: 'ECONNRESET' }),
    { rows: [] },
  ]);
  await db.read('SELECT 1');
  assert.equal(state.queries.length, 2);
});

// ---------- write ----------

test('write: успіх повертає результат', async () => {
  const { db, state } = makeDb([{ rowCount: 1 }]);
  assert.deepEqual(await db.write('UPDATE t SET a = $1', [1]), { rowCount: 1 });
  assert.deepEqual(state.queries, [['UPDATE t SET a = $1', [1]]]);
});

for (const code of ['40001', '40P01', 'ECONNREFUSED']) {
  test(`write: безпечний код ${code} повторюється`, async () => {
    const { db, state } = makeDb([failure(code), failure(code), { rowCount: 1 }]);
    assert.deepEqual(await db.write('INSERT'), { rowCount: 1 });
    assert.equal(state.queries.length, 3);
  });
}

for (const code of [
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  '57P01',
  '08000',
  '08001',
  '08003',
  '08006',
]) {
  test(`write: небезпечний transient ${code} не повторюється → 503 з першої спроби`, async () => {
    logLines.length = 0;
    const { db, state } = makeDb([failure(code), { rowCount: 1 }]);
    await assert.rejects(() => db.write('INSERT'), DataSourceUnavailableError);
    assert.equal(state.queries.length, 1, 'запис не можна повторювати наосліп');
    assert.deepEqual(
      transientLogs().map((line) => [line.label, line.attempt]),
      [['write', 1]],
    );
  });
}

test('write: безпечний код вичерпує 3 спроби → 503', async () => {
  const { db, state } = makeDb([
    failure('40001'),
    failure('40001'),
    failure('40001'),
    { rowCount: 1 },
  ]);
  await assert.rejects(() => db.write('INSERT'), DataSourceUnavailableError);
  assert.equal(state.queries.length, 3);
});

test('write: унікальність (23505) кидається як є', async () => {
  const original = failure('23505');
  const { db } = makeDb([original]);
  await assert.rejects(
    () => db.write('INSERT'),
    (error) => error === original,
  );
});

// ---------- transaction ----------

test('transaction: BEGIN → робота → COMMIT, з’єднання звільняється, результат повертається', async () => {
  const { db, state } = makeDb();
  state.clientScript.push({}, { rows: [{ n: 5 }] }, {});
  const result = await db.transaction(async (tx) => (await tx.query('SELECT $1', [5])).rows[0].n);
  assert.equal(result, 5);
  assert.deepEqual(
    state.queries.map(([text]) => text),
    ['BEGIN', 'SELECT $1', 'COMMIT'],
  );
  assert.deepEqual(state.queries[1][1], [5]);
  assert.equal(state.released, 1);
});

test('transaction: помилка роботи → ROLLBACK, без COMMIT, з’єднання звільнено, помилка та сама', async () => {
  const original = failure('23505');
  const { db, state } = makeDb();
  await assert.rejects(
    () =>
      db.transaction(async () => {
        throw original;
      }),
    (error) => error === original,
  );
  assert.deepEqual(
    state.queries.map(([text]) => text),
    ['BEGIN', 'ROLLBACK'],
  );
  assert.equal(state.released, 1);
});

test('transaction: збій самого ROLLBACK не маскує початкову помилку', async () => {
  const original = failure('23505', 'original');
  const { db, state } = makeDb();
  state.rollbackFails = true;
  await assert.rejects(
    () =>
      db.transaction(async () => {
        throw original;
      }),
    (error) => error === original,
  );
  assert.equal(state.released, 1);
});

test('transaction: 40001 двічі → кожна спроба з ROLLBACK, третя успішна з COMMIT', async () => {
  const { db, state } = makeDb();
  let attempts = 0;
  const result = await db.transaction(async () => {
    attempts += 1;
    if (attempts < 3) throw failure('40001');
    return 'done';
  });
  assert.equal(result, 'done');
  assert.equal(attempts, 3);
  assert.deepEqual(
    state.queries.map(([text]) => text),
    ['BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT'],
  );
  assert.equal(state.released, 3);
});

test('transaction: 40P01 теж повторюється; 3 невдачі → 503', async () => {
  const { db, state } = makeDb();
  let attempts = 0;
  await assert.rejects(
    () =>
      db.transaction(async () => {
        attempts += 1;
        throw failure('40P01');
      }),
    DataSourceUnavailableError,
  );
  assert.equal(attempts, 3);
  assert.equal(state.released, 3);
});

test('transaction: ECONNRESET під час роботи не повторюється (результат COMMIT невідомий)', async () => {
  logLines.length = 0;
  const { db } = makeDb();
  let attempts = 0;
  await assert.rejects(
    () =>
      db.transaction(async () => {
        attempts += 1;
        throw failure('ECONNRESET');
      }),
    DataSourceUnavailableError,
  );
  assert.equal(attempts, 1);
  assert.deepEqual(
    transientLogs().map((line) => line.label),
    ['transaction'],
  );
});

test('transaction: ECONNREFUSED при підключенні повторюється', async () => {
  const { db, state } = makeDb();
  state.connectScript = [failure('ECONNREFUSED')];
  const result = await db.transaction(async () => 'ok');
  assert.equal(result, 'ok');
  assert.equal(state.connects, 2);
});

test('ping: виконує SELECT now() і логує serverTime', async () => {
  logLines.length = 0;
  const { db, state } = makeDb([{ rows: [{ now: '2026-12-19T00:00:00.000Z' }] }]);
  await db.ping();
  assert.deepEqual(state.queries, [['SELECT now() AS now', undefined]]);
  const started = logLines.find((line) => line.msg === 'db_query_started');
  assert.equal(started.op, 'ping');
  const connected = logLines.find((line) => line.msg === 'db_connected');
  assert.equal(connected.serverTime, '2026-12-19T00:00:00.000Z');
});

// ---------- pool ----------

test('close завершує пул', async () => {
  const { db, state } = makeDb();
  await db.close();
  assert.equal(state.ended, true);
});

test('типовий пул отримує connectionString, max=10 і timeouts=2000', async () => {
  const originalPool = pg.Pool;
  let options;
  pg.Pool = class {
    constructor(value) {
      options = value;
    }
    on() {}
    async end() {}
  };
  try {
    const db = createDb({ databaseUrl: 'postgres://u:p@127.0.0.1:1/db' });
    await db.close();
    assert.deepEqual(options, {
      connectionString: 'postgres://u:p@127.0.0.1:1/db',
      max: 10,
      connectionTimeoutMillis: 2000,
    });
  } finally {
    pg.Pool = originalPool;
  }
});

test('помилка простоюючого з’єднання пулу логується й не валить процес', () => {
  logLines.length = 0;
  const { state } = makeDb();
  state.handlers.error(new Error('idle client lost'));
  const line = logLines.find((entry) => entry.msg === 'db_pool_error');
  assert.equal(line.level, 'error');
  assert.equal(line.reason, 'idle client lost');
});
