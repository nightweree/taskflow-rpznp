import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createTasksService, STATUS_TRANSITIONS } from '../../src/services/tasks.js';
import { AppError } from '../../src/errors/index.js';
import { asUser, makeRepos, logLines, PROJECT_ID, TAG_A, TAG_B, USER_ID } from './helpers.js';

const STATUSES = Object.keys(STATUS_TRANSITIONS);
const hashOf = (task, tagIds) =>
  createHash('sha256').update(JSON.stringify({ task, tagIds })).digest('hex');

const baseTask = {
  projectId: PROJECT_ID,
  assigneeId: null,
  title: 'Задача',
  status: 'todo',
  priority: 2,
  dueAt: null,
};

test('матриця переходів містить рівно п’ять статусів і дозволені напрямки', () => {
  assert.deepEqual(STATUS_TRANSITIONS, {
    todo: ['in_progress', 'cancelled'],
    in_progress: ['review', 'cancelled'],
    review: ['done', 'in_progress', 'cancelled'],
    done: [],
    cancelled: [],
  });
});

// ---------- create ----------

test('create: без користувача в контексті → 401', async () => {
  const { repos } = makeRepos();
  const service = createTasksService({ repos });
  await assert.rejects(
    () => asUser(() => service.create({ projectId: PROJECT_ID, title: 'x' }), null),
    (error) => error instanceof AppError && error.status === 401,
  );
});

test('create: чужий або неіснуючий проєкт → 404, задачу не створено', async () => {
  const { repos, calls } = makeRepos({ projects: { findAccessible: async () => null } });
  const service = createTasksService({ repos });
  await assert.rejects(
    () => asUser(() => service.create({ projectId: PROJECT_ID, title: 'x' })),
    (error) => error.status === 404 && error.message === 'Проєкт не знайдено',
  );
  assert.ok(!calls.some(([name]) => name === 'tasks.createWithTags'));
});

test('create: проєкт шукається серед доступних поточному користувачу', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() => service.create({ projectId: PROJECT_ID, title: 'x' }));
  assert.deepEqual(calls[0], ['projects.findAccessible', PROJECT_ID, USER_ID]);
});

test('create: виконавець не є учасником проєкту → 400, задачу не створено', async () => {
  const { repos, calls } = makeRepos({ projects: { isMember: async () => false } });
  const service = createTasksService({ repos });
  await assert.rejects(
    () => asUser(() => service.create({ projectId: PROJECT_ID, title: 'x', assigneeId: TAG_A })),
    (error) => error.status === 400 && error.message === 'Виконавець має бути учасником проєкту',
  );
  assert.ok(!calls.some(([name]) => name === 'tasks.createWithTags'));
});

test('create: виконавець-учасник зберігається; без assigneeId перевірки членства немає', async () => {
  const withAssignee = makeRepos();
  let created = await asUser(() =>
    createTasksService({ repos: withAssignee.repos }).create({
      projectId: PROJECT_ID,
      title: 'x',
      assigneeId: TAG_A,
    }),
  );
  assert.equal(created.assigneeId, TAG_A);
  assert.ok(withAssignee.calls.some(([name]) => name === 'projects.isMember'));

  const withoutAssignee = makeRepos();
  created = await asUser(() =>
    createTasksService({ repos: withoutAssignee.repos }).create({
      projectId: PROJECT_ID,
      title: 'x',
    }),
  );
  assert.equal(created.assigneeId, null);
  assert.ok(!withoutAssignee.calls.some(([name]) => name === 'projects.isMember'));
});

test('create: тег, якого немає або який чужий → 404, задачу не створено', async () => {
  const { repos, calls } = makeRepos({
    tags: { findManyOwned: async () => [{ id: TAG_A }] },
  });
  const service = createTasksService({ repos });
  await assert.rejects(
    () =>
      asUser(() => service.create({ projectId: PROJECT_ID, title: 'x', tagIds: [TAG_A, TAG_B] })),
    (error) => error.status === 404 && error.message === 'Тег не знайдено',
  );
  assert.ok(!calls.some(([name]) => name === 'tasks.createWithTags'));
});

test('create: теги дедуплікуються й сортуються, перевіряються за власником', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() =>
    service.create({ projectId: PROJECT_ID, title: 'x', tagIds: [TAG_B, TAG_A, TAG_B] }),
  );
  const lookup = calls.find(([name]) => name === 'tags.findManyOwned');
  assert.deepEqual(lookup.slice(1), [USER_ID, [TAG_A, TAG_B]]);
  const create = calls.find(([name]) => name === 'tasks.createWithTags');
  assert.deepEqual(create[1].tagIds, [TAG_A, TAG_B]);
});

test('create: без tagIds передає порожній список', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() => service.create({ projectId: PROJECT_ID, title: 'x' }));
  assert.deepEqual(calls.find(([name]) => name === 'tasks.createWithTags')[1].tagIds, []);
});

test('create: значення за замовчуванням і обрізання назви', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() => service.create({ projectId: PROJECT_ID, title: '  Назва  ' }));
  const { task, actorId } = calls.find(([name]) => name === 'tasks.createWithTags')[1];
  assert.deepEqual(task, { ...baseTask, title: 'Назва' });
  assert.equal(actorId, USER_ID);
});

test('create: передані числовий priority і dueAt зберігаються', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() =>
    service.create({
      projectId: PROJECT_ID,
      title: 'x',
      priority: 1,
      dueAt: '2026-12-31T10:00:00.000Z',
    }),
  );
  const { task } = calls.find(([name]) => name === 'tasks.createWithTags')[1];
  assert.equal(task.priority, 1);
  assert.equal(task.dueAt, '2026-12-31T10:00:00.000Z');
});

test('create: без Idempotency-Key ідемпотентність не передається', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() => service.create({ projectId: PROJECT_ID, title: 'x' }));
  assert.equal(calls.find(([name]) => name === 'tasks.createWithTags')[1].idempotency, null);
});

test('create: з ключем передає userId, ключ і стабільний хеш тіла', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() =>
    service.create({ projectId: PROJECT_ID, title: 'Задача', tagIds: [TAG_B, TAG_A] }, 'key-12345'),
  );
  const { idempotency } = calls.find(([name]) => name === 'tasks.createWithTags')[1];
  assert.deepEqual(idempotency, {
    userId: USER_ID,
    key: 'key-12345',
    requestHash: hashOf(baseTask, [TAG_A, TAG_B]),
  });
});

test('create: хеш не залежить від порядку тегів, але залежить від змісту', async () => {
  const hashes = [];
  for (const input of [
    { tagIds: [TAG_A, TAG_B] },
    { tagIds: [TAG_B, TAG_A] },
    { tagIds: [TAG_A] },
    { tagIds: [TAG_A, TAG_B], title: 'Інша' },
  ]) {
    const { repos, calls } = makeRepos();
    const service = createTasksService({ repos });
    await asUser(() =>
      service.create({ projectId: PROJECT_ID, title: 'Задача', ...input }, 'key-12345'),
    );
    hashes.push(calls.find(([name]) => name === 'tasks.createWithTags')[1].idempotency.requestHash);
  }
  assert.equal(hashes[0], hashes[1]);
  assert.notEqual(hashes[0], hashes[2]);
  assert.notEqual(hashes[0], hashes[3]);
});

test('create: повертає задачу й логує подію; повтор логується окремо', async () => {
  logLines.length = 0;
  const { repos } = makeRepos();
  const created = await asUser(() =>
    createTasksService({ repos }).create({ projectId: PROJECT_ID, title: 'x' }),
  );
  assert.equal(created.id, 'task-1');
  assert.equal(logLines.find((line) => line.msg === 'task_created').taskId, 'task-1');

  logLines.length = 0;
  const replay = makeRepos({
    tasks: { createWithTags: async () => ({ task: { id: 'old' }, replayed: true }) },
  });
  const old = await asUser(() =>
    createTasksService({ repos: replay.repos }).create(
      { projectId: PROJECT_ID, title: 'x' },
      'key-12345',
    ),
  );
  assert.equal(old.id, 'old');
  assert.ok(logLines.some((line) => line.msg === 'task_create_replayed' && line.taskId === 'old'));
  assert.ok(!logLines.some((line) => line.msg === 'task_created'));
});

// ---------- changeStatus ----------

for (const from of STATUSES) {
  for (const to of STATUSES) {
    const allowed = STATUS_TRANSITIONS[from].includes(to);
    test(`changeStatus: ${from} → ${to} ${allowed ? 'дозволено' : 'заборонено'}`, async () => {
      const { repos, calls } = makeRepos({
        tasks: { findAccessible: async () => ({ id: 't1', status: from }) },
      });
      const service = createTasksService({ repos });
      const run = () => asUser(() => service.changeStatus('t1', to));
      if (allowed) {
        const updated = await run();
        assert.deepEqual(updated, { id: 't1', status: to });
        assert.deepEqual(calls.find(([name]) => name === 'tasks.updateStatus')[1], {
          id: 't1',
          userId: USER_ID,
          status: to,
          from,
        });
      } else {
        await assert.rejects(
          run,
          (error) =>
            error.status === 409 &&
            error.code === 'INVALID_STATUS_TRANSITION' &&
            error.message === `Перехід ${from} → ${to} недопустимий`,
        );
        assert.ok(!calls.some(([name]) => name === 'tasks.updateStatus'));
      }
    });
  }
}

test('changeStatus: задача зникла або одночасно змінена → 409', async () => {
  const { repos } = makeRepos({
    tasks: {
      findAccessible: async () => ({ id: 't1', status: 'todo' }),
      updateStatus: async () => null,
    },
  });
  await assert.rejects(
    () => asUser(() => createTasksService({ repos }).changeStatus('t1', 'in_progress')),
    (error) =>
      error.status === 409 &&
      error.code === 'INVALID_STATUS_TRANSITION' &&
      error.message === 'Стан задачі вже змінився; повторіть запит',
  );
});

test('changeStatus: чужа або неіснуюча задача → 404', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await assert.rejects(
    () => asUser(() => service.changeStatus('t1', 'in_progress')),
    (error) => error.status === 404 && error.message === 'Задачу не знайдено',
  );
  assert.deepEqual(calls[0], ['tasks.findAccessible', 't1', USER_ID]);
  assert.ok(!calls.some(([name]) => name === 'tasks.updateStatus'));
});

test('changeStatus: логує перехід', async () => {
  logLines.length = 0;
  const { repos } = makeRepos({
    tasks: { findAccessible: async () => ({ id: 't1', status: 'todo' }) },
  });
  const service = createTasksService({ repos });
  await asUser(() => service.changeStatus('t1', 'in_progress'));
  const line = logLines.find((entry) => entry.msg === 'task_status_changed');
  assert.deepEqual(
    { taskId: line.taskId, from: line.from, to: line.to },
    { taskId: 't1', from: 'todo', to: 'in_progress' },
  );
});

// ---------- list ----------

test('list: додає userId до фільтра й повертає результат репозиторію', async () => {
  const { repos, calls } = makeRepos({
    tasks: { list: async () => [{ id: 'a' }] },
  });
  const service = createTasksService({ repos });
  const result = await asUser(() => service.list({ status: 'done', tagId: TAG_A }));
  assert.deepEqual(result, [{ id: 'a' }]);
  assert.equal(
    calls.find(([name]) => name === 'tasks.list'),
    undefined,
    'перевизначена заглушка не пише виклики',
  );
});

test('list: фільтр передається разом із userId', async () => {
  let received = null;
  const { repos } = makeRepos({
    tasks: {
      list: async (arg) => {
        received = arg;
        return [];
      },
    },
  });
  const service = createTasksService({ repos });
  await asUser(() => service.list({ status: 'done', tagId: TAG_A }));
  assert.deepEqual(received, { userId: USER_ID, status: 'done', tagId: TAG_A });
});

test('list: без користувача → 401', async () => {
  const { repos } = makeRepos();
  const service = createTasksService({ repos });
  await assert.rejects(
    () => asUser(() => service.list({}), null),
    (error) => error.status === 401,
  );
});
