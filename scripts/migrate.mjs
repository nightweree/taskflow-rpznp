// Мінімальний раннер міграцій: migrations/*.sql за порядком імен, кожна в окремій транзакції.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { config } from '../src/config/index.js';

const dir = resolve(import.meta.dirname, '..', 'migrations');
const client = new pg.Client({ connectionString: config.databaseUrl });
await client.connect();

try {
  await client.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  const applied = new Set(
    (await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version),
  );
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    await client.query('BEGIN');
    try {
      await client.query(readFileSync(join(dir, file), 'utf8'));
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`застосовано ${file}`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  console.log('Міграції актуальні.');
} catch (error) {
  console.error('Міграція не вдалася:', error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
