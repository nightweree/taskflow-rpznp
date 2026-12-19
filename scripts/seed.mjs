// Seed (E10): окремо від міграцій і поза контейнером. Створює демо-користувача з проєктом,
// якщо його ще немає. Пароль — лише зі змінної SEED_PASSWORD, у репозиторії його немає.
// Використання: DATABASE_URL=… SEED_PASSWORD=… npm run seed
import pg from 'pg';
import { config } from '../src/config/index.js';
import { hashPassword } from '../src/services/password.js';

const email = process.env.SEED_EMAIL ?? 'demo@taskflow.dev';
const password = process.env.SEED_PASSWORD;
if (!password || password.length < 8) {
  console.error('Задайте SEED_PASSWORD (щонайменше 8 символів).');
  process.exit(2);
}

const client = new pg.Client({ connectionString: config.databaseUrl });
await client.connect();
try {
  await client.query('BEGIN');
  const existing = await client.query('SELECT id FROM users WHERE lower(email) = lower($1)', [
    email,
  ]);
  if (existing.rowCount > 0) {
    console.log(`Користувач ${email} уже є, нічого не змінюю.`);
  } else {
    const { rows } = await client.query(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id',
      [email, await hashPassword(password)],
    );
    const project = await client.query(
      'INSERT INTO projects (owner_id, name) VALUES ($1, $2) RETURNING id',
      [rows[0].id, 'Демо'],
    );
    await client.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)', [
      project.rows[0].id,
      rows[0].id,
    ]);
    console.log(`Створено ${email} з проєктом «Демо».`);
  }
  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  console.error('Seed не вдався:', error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
