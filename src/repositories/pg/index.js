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

// Один запит повертає задачі разом із тегами (без N+1). Доступ — лише для учасників проєкту.
// Спочатку відбираємо сторінку задач, і лише потім приєднуємо теги (D7):
// агрегація тегів виконується для <= limit рядків, а не для всіх доступних задач.
const SELECT_TASKS = `
  WITH page AS (
    SELECT t.*
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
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
  const selectTasks = (client, { userId, id, projectId, status, tagId, limit = 50, offset = 0 }) =>
    client
      .query(SELECT_TASKS, [
        userId,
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
        return db.transaction(async (tx) => {
          const { rows } = await tx.query(
            'INSERT INTO projects (owner_id, name) VALUES ($1, $2) RETURNING *',
            [ownerId, name],
          );
          await tx.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)', [
            rows[0].id,
            ownerId,
          ]);
          return mapProject(rows[0]);
        });
      },
      async listForUser(userId) {
        const { rows } = await db.read(
          `SELECT p.*
             FROM projects p
             JOIN project_members pm ON pm.project_id = p.id
            WHERE pm.user_id = $1
            ORDER BY p.created_at, p.id`,
          [userId],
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
      async findAccessible(id, userId) {
        const { rows } = await db.read(
          `SELECT p.*
             FROM projects p
             JOIN project_members pm ON pm.project_id = p.id
            WHERE p.id = $1 AND pm.user_id = $2`,
          [id, userId],
        );
        return rows[0] ? mapProject(rows[0]) : null;
      },
      async isMember(projectId, userId) {
        const { rowCount } = await db.read(
          'SELECT 1 FROM project_members WHERE project_id = $1 AND user_id = $2',
          [projectId, userId],
        );
        return rowCount > 0;
      },
      async addMember({ projectId, userId }) {
        const { rows } = await db.write(
          `INSERT INTO project_members (project_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT (project_id, user_id) DO NOTHING
           RETURNING project_id, user_id, joined_at`,
          [projectId, userId],
        );
        if (rows.length === 0) {
          throw new ConflictError('Користувач уже є учасником проєкту', 'ALREADY_MEMBER');
        }
        return {
          projectId: rows[0].project_id,
          userId: rows[0].user_id,
          joinedAt: iso(rows[0].joined_at),
        };
      },
      async listMembers(projectId) {
        const { rows } = await db.read(
          `SELECT u.id, u.email, pm.joined_at
             FROM project_members pm
             JOIN users u ON u.id = pm.user_id
            WHERE pm.project_id = $1
            ORDER BY pm.joined_at, u.email`,
          [projectId],
        );
        return rows.map((row) => ({
          id: row.id,
          email: row.email,
          joinedAt: iso(row.joined_at),
        }));
      },
      async getProgress(projectId) {
        const { rows } = await db.read(
          `SELECT count(*) FILTER (WHERE status = 'done') AS done,
                  count(*) FILTER (WHERE status <> 'cancelled') AS total,
                  count(*) FILTER (WHERE status = 'cancelled') AS cancelled
             FROM tasks
            WHERE project_id = $1`,
          [projectId],
        );
        const done = Number(rows[0].done);
        const total = Number(rows[0].total);
        return {
          done,
          total,
          percent: total === 0 ? 0 : Math.round((done / total) * 100),
          cancelled: Number(rows[0].cancelled),
        };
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
      createWithTags({ task, tagIds, idempotency, actorId }) {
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

          const [created] = await selectTasks(tx, { userId: actorId, id: taskId });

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

      async findAccessible(id, userId) {
        const [task] = await selectTasks({ query: db.read }, { userId, id });
        return task ?? null;
      },

      async updateStatus({ id, userId, status, from }) {
        const { rows } = await db.write(
          `UPDATE tasks t
              SET status = $3, updated_at = now()
            WHERE t.id = $1
              AND t.status = $4
              AND EXISTS (
                SELECT 1 FROM project_members pm
                 WHERE pm.project_id = t.project_id AND pm.user_id = $2
              )
            RETURNING t.id`,
          [id, userId, status, from],
        );
        if (rows.length === 0) return null;
        const [task] = await selectTasks({ query: db.read }, { userId, id });
        return task ?? null;
      },

      list({ userId, projectId, status, tagId, limit, offset }) {
        return selectTasks({ query: db.read }, { userId, projectId, status, tagId, limit, offset });
      },
    },
  };
}
