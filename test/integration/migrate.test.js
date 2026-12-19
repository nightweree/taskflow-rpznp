// Раннер міграцій на справжньому PostgreSQL (E10, E11): окрема тимчасова база на кожен прогін.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { runPhase, splitStatements } from '../../scripts/migrate.mjs';
import { testDatabaseUrl } from './helpers.js';

const dbName = `taskflow_migrate_${process.pid}`;
const adminUrl = testDatabaseUrl();
const url = (() => {
  const parsed = new URL(adminUrl);
  parsed.pathname = `/${dbName}`;
  return parsed.toString();
})();
const quiet = () => {};

async function admin(sql) {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

async function query(sql, params) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows;
  } finally {
    await client.end();
  }
}

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
  for (const [path, sql] of Object.entries(files)) {
    mkdirSync(join(dir, path.split('/')[0]), { recursive: true });
    writeFileSync(join(dir, path), sql);
  }
  return dir;
}

before(() => admin(`CREATE DATABASE ${dbName}`));
after(() => admin(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`));

test('splitStatements: по оператору, коментарі відкинуто', () => {
  assert.deepEqual(splitStatements('-- c\nDROP INDEX x;\n\nCREATE INDEX y ON t (a);\n'), [
    'DROP INDEX x',
    'CREATE INDEX y ON t (a)',
  ]);
});

test('E11: два раннери одночасно застосовують schema-міграцію один раз', async () => {
  const dir = fixture({
    'schema/0001_t.sql': 'CREATE TABLE t (id int PRIMARY KEY, n int); SELECT pg_sleep(0.3);',
  });
  const [a, b] = await Promise.all([
    runPhase({ databaseUrl: url, phase: 'schema', dir, log: quiet }),
    runPhase({ databaseUrl: url, phase: 'schema', dir, log: quiet }),
  ]);
  assert.deepEqual([...a.applied, ...b.applied], ['schema/0001_t.sql']);
  const rows = await query("SELECT version FROM schema_migrations WHERE version LIKE 'schema/%'");
  assert.equal(rows.length, 1);
});

test('E10: index-фаза будує індекс CONCURRENTLY поза транзакцією, індекс валідний', async () => {
  const dir = fixture({
    'index/0001_t_n.sql':
      '-- великий індекс\nCREATE INDEX CONCURRENTLY IF NOT EXISTS t_n_idx ON t (n);\n',
  });
  const result = await runPhase({ databaseUrl: url, phase: 'index', dir, log: quiet });
  assert.deepEqual(result.applied, ['index/0001_t_n.sql']);
  const rows = await query(
    "SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = 't_n_idx'",
  );
  assert.deepEqual(rows, [{ indisvalid: true }]);
});

test('E10: неблокуюча фаза пропускається, якщо інший раннер уже тримає блокування', async () => {
  const holder = new pg.Client({ connectionString: url });
  await holder.connect();
  try {
    await holder.query("SELECT pg_advisory_lock(hashtext('taskflow:migrate:data'))");
    const dir = fixture({ 'data/0001_fill.sql': 'INSERT INTO t VALUES (1, 1);' });
    const result = await runPhase({ databaseUrl: url, phase: 'data', dir, log: quiet });
    assert.equal(result.skipped, true);
    assert.deepEqual(await query('SELECT count(*)::int AS n FROM t'), [{ n: 0 }]);
  } finally {
    await holder.end();
  }
});

test('E2: помилка schema-міграції відкочує файл і не записує версію; повтор після виправлення', async () => {
  const broken = fixture({ 'schema/0002_bad.sql': 'ALTER TABLE t ADD COLUMN x int; SELECT 1/0;' });
  await assert.rejects(
    runPhase({ databaseUrl: url, phase: 'schema', dir: broken, log: quiet }),
    /0002_bad\.sql: division by zero/,
  );
  const columns = await query(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 't' AND column_name = 'x'",
  );
  assert.equal(columns.length, 0);

  const fixed = fixture({ 'schema/0002_bad.sql': 'ALTER TABLE t ADD COLUMN x int;' });
  const result = await runPhase({ databaseUrl: url, phase: 'schema', dir: fixed, log: quiet });
  assert.deepEqual(result.applied, ['schema/0002_bad.sql']);
});

test('E10: schema-фаза не висить на заблокованій таблиці — lock_timeout 5 с', async () => {
  const holder = new pg.Client({ connectionString: url });
  await holder.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('LOCK TABLE t IN ACCESS SHARE MODE');
    const dir = fixture({ 'schema/0003_add.sql': 'ALTER TABLE t ADD COLUMN y int;' });
    const started = Date.now();
    await assert.rejects(
      runPhase({ databaseUrl: url, phase: 'schema', dir, log: quiet }),
      /lock timeout/,
    );
    assert.ok(Date.now() - started < 15_000);
  } finally {
    await holder.query('ROLLBACK');
    await holder.end();
  }
});
