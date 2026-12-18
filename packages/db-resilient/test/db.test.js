import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../index.js';

class DataSourceUnavailableError extends Error {
  status = 503;
}

// Логер-заглушка: бібліотека отримує його через DI, глобального логера в ній немає.
const logLines = [];
const logger = {
  warn: (msg, fields) => logLines.push({ level: 'warn', msg, ...fields }),
  error: (msg, fields) => logLines.push({ level: 'error', msg, ...fields }),
};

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
  const db = createDb({
    pool,
    logger,
    createUnavailableError: () => new DataSourceUnavailableError(),
    retryDelayMs: 1,
    ...extra,
  });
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
  const { db } = makeDb([failure('40001'), failure('40001'), failure('40001')], {
    retryDelayMs: 25,
  });
  const started = Date.now();
  await assert.rejects(() => db.read('SELECT 1'), DataSourceUnavailableError);
  assert.ok(Date.now() - started >= 70, 'очікували 25 + 50 мс пауз');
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

// ---------- pool ----------

test('close завершує пул', async () => {
  const { db, state } = makeDb();
  await db.close();
  assert.equal(state.ended, true);
});

test('помилка простоюючого з’єднання пулу логується й не валить процес', () => {
  logLines.length = 0;
  const { state } = makeDb();
  state.handlers.error(new Error('idle client lost'));
  const line = logLines.find((entry) => entry.msg === 'db_pool_error');
  assert.equal(line.level, 'error');
  assert.equal(line.reason, 'idle client lost');
});

// ---------- DI-контракт ----------

test('без pool, logger або createUnavailableError — TypeError', () => {
  const { pool } = fakePool();
  assert.throws(() => createDb({ logger, createUnavailableError: () => new Error() }), TypeError);
  assert.throws(() => createDb({ pool, createUnavailableError: () => new Error() }), TypeError);
  assert.throws(() => createDb({ pool, logger }), TypeError);
});

test('maxAttempts налаштовується; фабрика помилки отримує останню причину', async () => {
  let cause;
  const { db, state } = makeDb([failure('ECONNRESET', 'a'), failure('ECONNRESET', 'b')], {
    maxAttempts: 2,
    createUnavailableError: (reason) => {
      cause = reason;
      return new DataSourceUnavailableError();
    },
  });
  await assert.rejects(() => db.read('SELECT 1'), DataSourceUnavailableError);
  assert.equal(state.queries.length, 2);
  assert.equal(cause.message, 'b');
});
