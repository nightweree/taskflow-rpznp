// Раннер міграцій (E10, E11). Фази — каталоги migrations/<фаза>/*.sql за порядком імен:
//   schema — блокуюча: до старту сервера, кожен файл у транзакції з lock_timeout;
//   data   — неблокуюча: у фоні після старту, кожен файл у транзакції, без таймауту;
//   index  — неблокуюча: у фоні, поза транзакцією (CREATE INDEX CONCURRENTLY), без таймауту.
// Кожна фаза тримає pg_advisory_lock, тож паралельні раннери не застосують файл двічі.
// Використання: node scripts/migrate.mjs [schema|data|index|all] (за замовчуванням all).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';

export const PHASES = ['schema', 'data', 'index'];

const SETTINGS = {
  schema: { transaction: true, lockTimeout: '5s', statementTimeout: '60s', waitForLock: true },
  data: { transaction: true, lockTimeout: '0', statementTimeout: '0', waitForLock: false },
  index: { transaction: false, lockTimeout: '0', statementTimeout: '0', waitForLock: false },
};

const LOCK_WAIT_MS = 60_000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Файл index-фази виконується по одному оператору: кілька операторів в одному запиті
// PostgreSQL загортає в неявну транзакцію, а CONCURRENTLY в транзакції заборонено.
export const splitStatements = (sql) =>
  sql
    .split(/;\s*(?:\n|$)/)
    .map((part) =>
      part
        .split('\n')
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n')
        .trim(),
    )
    .filter(Boolean);

async function acquireLock(client, phase, wait, log) {
  const key = `taskflow:migrate:${phase}`;
  const started = Date.now();
  for (;;) {
    const { rows } = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [key]);
    if (rows[0].ok) return true;
    if (!wait) return false;
    if (Date.now() - started > LOCK_WAIT_MS) throw new Error(`не дочекався блокування ${key}`);
    log(`фаза ${phase}: чекаю, поки інший раннер завершить`);
    await sleep(500);
  }
}

export async function runPhase({ databaseUrl, phase, dir, log = console.log }) {
  const settings = SETTINGS[phase];
  if (!settings) throw new Error(`невідома фаза ${phase}`);
  const phaseDir = join(dir, phase);
  const files = existsSync(phaseDir)
    ? readdirSync(phaseDir)
        .filter((name) => name.endsWith('.sql'))
        .sort()
    : [];

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  const applied = [];
  try {
    await client.query(`SET lock_timeout = '${settings.lockTimeout}'`);
    await client.query(`SET statement_timeout = '${settings.statementTimeout}'`);
    if (!(await acquireLock(client, phase, settings.waitForLock, log))) {
      log(`фаза ${phase}: інший раннер уже працює, пропускаю`);
      return { applied, skipped: true };
    }
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const done = new Set(
      (await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version),
    );

    for (const file of files) {
      const version = `${phase}/${file}`;
      if (done.has(version)) continue;
      const sql = readFileSync(join(phaseDir, file), 'utf8');
      if (settings.transaction) {
        await client.query('BEGIN');
        try {
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw new Error(`${version}: ${error.message}`, { cause: error });
        }
      } else {
        try {
          for (const statement of splitStatements(sql)) await client.query(statement);
        } catch (error) {
          throw new Error(`${version}: ${error.message}`, { cause: error });
        }
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
      }
      applied.push(version);
      log(`застосовано ${version}`);
    }
    log(`фаза ${phase}: актуальна`);
    return { applied, skipped: false };
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);

if (isMain) {
  const { config } = await import('../src/config/index.js');
  const arg = process.argv[2] ?? 'all';
  const phases = arg === 'all' ? PHASES : arg.split(',');
  const dir = resolve(import.meta.dirname, '..', 'migrations');
  try {
    for (const phase of phases) await runPhase({ databaseUrl: config.databaseUrl, phase, dir });
  } catch (error) {
    console.error('Міграція не вдалася:', error.message);
    process.exitCode = 1;
  }
}
