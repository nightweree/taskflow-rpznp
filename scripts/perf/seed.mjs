// Наповнює БД даними для навантаження: 1 користувач, 20 проєктів, 200 тегів, 50 000 задач.
import pg from 'pg';
import { config } from '../../src/config/index.js';

const TASKS = Number(process.env.PERF_TASKS ?? 50000);
const HASH_OF_DEMO_PASS =
  'scrypt$2f9238028e861578c3faa5885c4628e6$344527dbb570567d91a9eead6bd73b9adfd0b3cd0bc03def26b59231a683e2e2';

const client = new pg.Client({ connectionString: config.databaseUrl });
await client.connect();

try {
  await client.query('TRUNCATE users, idempotency_keys RESTART IDENTITY CASCADE');
  const { rows } = await client.query(
    "INSERT INTO users (email, password_hash) VALUES ('perf@taskflow.dev', $1) RETURNING id",
    [HASH_OF_DEMO_PASS],
  );
  const userId = rows[0].id;
  await client.query(
    "INSERT INTO projects (owner_id, name) SELECT $1, 'Проєкт ' || g FROM generate_series(1, 20) g",
    [userId],
  );
  await client.query(
    'INSERT INTO project_members (project_id, user_id) SELECT id, $1 FROM projects',
    [userId],
  );
  await client.query(
    "INSERT INTO tags (owner_id, name) SELECT $1, 'тег-' || g FROM generate_series(1, 200) g",
    [userId],
  );
  await client.query(
    `WITH pa AS (SELECT array_agg(id ORDER BY id) AS ids FROM projects)
     INSERT INTO tasks (project_id, title, status, priority, due_at, created_at)
     SELECT pa.ids[1 + g % 20],
            'Задача ' || g,
            (ARRAY['todo','in_progress','review','done','cancelled'])[1 + floor(random() * 5)::int],
            (1 + floor(random() * 3)::int),
            now() + (g % 90) * interval '1 day',
            now() - (g % 1000) * interval '1 minute'
       FROM generate_series(1, $1) g CROSS JOIN pa`,
    [TASKS],
  );
  await client.query(
    `WITH ta AS (SELECT array_agg(id ORDER BY id) AS ids FROM tags),
          numbered AS (SELECT id, row_number() OVER (ORDER BY id) AS n FROM tasks)
     INSERT INTO task_tags (task_id, tag_id)
     SELECT numbered.id, ta.ids[1 + (numbered.n * 7 + k * 53) % 200]
       FROM numbered CROSS JOIN ta CROSS JOIN generate_series(0, 1) k
     ON CONFLICT DO NOTHING`,
  );
  await client.query('ANALYZE');
  const counts = await client.query(
    `SELECT (SELECT count(*) FROM tasks) AS tasks, (SELECT count(*) FROM task_tags) AS links`,
  );
  console.log('Дані готові:', counts.rows[0]);
} finally {
  await client.end();
}
