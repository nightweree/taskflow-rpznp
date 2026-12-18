import { ConflictError } from '../../errors/index.js';

const UNIQUE_VIOLATION = '23505';

const iso = (value) => (value ? new Date(value).toISOString() : null);

const mapUser = (row) => ({
  id: row.id,
  email: row.email,
  passwordHash: row.password_hash,
  createdAt: iso(row.created_at),
});

const mapProject = (row) => ({
  id: row.id,
  ownerId: row.owner_id,
  name: row.name,
  createdAt: iso(row.created_at),
});

const mapTag = (row) => ({ id: row.id, ownerId: row.owner_id, name: row.name });

const mapTask = (row) => ({
  id: row.id,
  projectId: row.project_id,
  assigneeId: row.assignee_id,
  title: row.title,
  status: row.status,
  priority: row.priority,
  dueAt: iso(row.due_at),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
  tags: row.tags ?? [],
});

// Один запит повертає задачі разом із тегами (без N+1). NULL-параметр вимикає фільтр.
// Спочатку відбираємо сторінку задач, і лише потім приєднуємо теги (D7):
// агрегація тегів виконується для <= limit рядків, а не для всіх задач власника.
const SELECT_TASKS = `
  WITH page AS (
    SELECT t.*
      FROM tasks t
      JOIN projects p ON p.id = t.project_id AND p.owner_id = $1
     WHERE ($2::uuid IS NULL OR t.id = $2)
       AND ($3::uuid IS NULL OR t.project_id = $3)
       AND ($4::text IS NULL OR t.status = $4)
       AND ($5::uuid IS NULL OR EXISTS (
             SELECT 1 FROM task_tags f WHERE f.task_id = t.id AND f.tag_id = $5))
     ORDER BY t.created_at, t.id
     LIMIT $6 OFFSET $7
  )
  SELECT page.*,
         COALESCE(
           (SELECT json_agg(json_build_object('id', g.id, 'name', g.name) ORDER BY g.name)
              FROM task_tags tt
              JOIN tags g ON g.id = tt.tag_id
             WHERE tt.task_id = page.id),
           '[]'
         ) AS tags
    FROM page
   ORDER BY page.created_at, page.id`;

export function createPgRepositories(db) {
  const selectTasks = (client, { ownerId, id, projectId, status, tagId, limit = 50, offset = 0 }) =>
    client
      .query(SELECT_TASKS, [
        ownerId,
        id ?? null,
        projectId ?? null,
        status ?? null,
        tagId ?? null,
        limit,
        offset,
      ])
      .then((result) => result.rows.map(mapTask));

  return {
    system: {
      // E9: готовність = БД відповідає (з тими самими ретраями, що й решта читань).
      async ping() {
        await db.read('SELECT 1');
      },
    },
    users: {
      async create({ email, passwordHash }) {
        try {
          const { rows } = await db.write(
            'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING *',
            [email, passwordHash],
          );
          return mapUser(rows[0]);
        } catch (error) {
          if (error.code === UNIQUE_VIOLATION) {
            throw new ConflictError('Email уже зайнятий', 'EMAIL_TAKEN');
          }
          throw error;
        }
      },
      async findByEmail(email) {
        const { rows } = await db.read('SELECT * FROM users WHERE lower(email) = lower($1)', [
          email,
        ]);
        return rows[0] ? mapUser(rows[0]) : null;
      },
    },

    projects: {
      async create({ ownerId, name }) {
        const { rows } = await db.write(
          'INSERT INTO projects (owner_id, name) VALUES ($1, $2) RETURNING *',
          [ownerId, name],
        );
        return mapProject(rows[0]);
      },
      async listByOwner(ownerId) {
        const { rows } = await db.read(
          'SELECT * FROM projects WHERE owner_id = $1 ORDER BY created_at, id',
          [ownerId],
        );
        return rows.map(mapProject);
      },
      async findOwned(id, ownerId) {
        const { rows } = await db.read('SELECT * FROM projects WHERE id = $1 AND owner_id = $2', [
          id,
          ownerId,
        ]);
        return rows[0] ? mapProject(rows[0]) : null;
      },
      async remove(id) {
        await db.write('DELETE FROM projects WHERE id = $1', [id]);
      },
    },

    tags: {
      async create({ ownerId, name }) {
        try {
          const { rows } = await db.write(
            'INSERT INTO tags (owner_id, name) VALUES ($1, $2) RETURNING *',
            [ownerId, name],
          );
          return mapTag(rows[0]);
        } catch (error) {
          if (error.code === UNIQUE_VIOLATION) {
            throw new ConflictError('Тег із такою назвою вже є', 'TAG_EXISTS');
          }
          throw error;
        }
      },
      async listByOwner(ownerId) {
        const { rows } = await db.read('SELECT * FROM tags WHERE owner_id = $1 ORDER BY name', [
          ownerId,
        ]);
        return rows.map(mapTag);
      },
      async findManyOwned(ownerId, ids) {
        if (ids.length === 0) return [];
        const { rows } = await db.read(
          'SELECT * FROM tags WHERE owner_id = $1 AND id = ANY($2::uuid[])',
          [ownerId, ids],
        );
        return rows.map(mapTag);
      },
    },

    tasks: {
      createWithTags({ task, tagIds, idempotency }) {
        return db.transaction(async (tx) => {
          if (idempotency) {
            const claimed = await tx.query(
              `INSERT INTO idempotency_keys (user_id, key, request_hash)
               VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING key`,
              [idempotency.userId, idempotency.key, idempotency.requestHash],
            );
            if (claimed.rowCount === 0) {
              const { rows } = await tx.query(
                'SELECT request_hash, response_body FROM idempotency_keys WHERE user_id = $1 AND key = $2',
                [idempotency.userId, idempotency.key],
              );
              if (rows[0].request_hash !== idempotency.requestHash) {
                throw new ConflictError(
                  'Idempotency-Key уже використано з іншим тілом',
                  'IDEMPOTENCY_KEY_REUSED',
                );
              }
              return { task: rows[0].response_body, replayed: true };
            }
          }

          const inserted = await tx.query(
            `INSERT INTO tasks (project_id, assignee_id, title, status, priority, due_at)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [task.projectId, task.assigneeId, task.title, task.status, task.priority, task.dueAt],
          );
          const taskId = inserted.rows[0].id;
          if (tagIds.length > 0) {
            await tx.query(
              'INSERT INTO task_tags (task_id, tag_id) SELECT $1, unnest($2::uuid[])',
              [taskId, tagIds],
            );
          }

          const owner = await tx.query('SELECT owner_id FROM projects WHERE id = $1', [
            task.projectId,
          ]);
          const [created] = await selectTasks(tx, { ownerId: owner.rows[0].owner_id, id: taskId });

          if (idempotency) {
            await tx.query(
              `UPDATE idempotency_keys SET response_status = 201, response_body = $3
                WHERE user_id = $1 AND key = $2`,
              [idempotency.userId, idempotency.key, JSON.stringify(created)],
            );
          }
          return { task: created, replayed: false };
        });
      },

      async findOwned(id, ownerId) {
        const [task] = await selectTasks({ query: db.read }, { ownerId, id });
        return task ?? null;
      },

      async updateStatus({ id, ownerId, status }) {
        await db.write('UPDATE tasks SET status = $2, updated_at = now() WHERE id = $1', [
          id,
          status,
        ]);
        const [task] = await selectTasks({ query: db.read }, { ownerId, id });
        return task;
      },

      list({ ownerId, projectId, status, tagId, limit, offset }) {
        return selectTasks(
          { query: db.read },
          { ownerId, projectId, status, tagId, limit, offset },
        );
      },
    },
  };
}
