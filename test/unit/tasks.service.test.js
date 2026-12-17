import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createTasksService, STATUS_ORDER } from '../../src/services/tasks.js';
import { AppError } from '../../src/errors/index.js';
import { asUser, makeRepos, logLines, PROJECT_ID, TAG_A, TAG_B, USER_ID } from './helpers.js';

const hashOf = (task, tagIds) =>
  createHash('sha256').update(JSON.stringify({ task, tagIds })).digest('hex');

const baseTask = {
  projectId: PROJECT_ID,
  assigneeId: null,
  title: 'Задача',
  status: 'todo',
  priority: 'medium',
  dueAt: null,
};

test('порядок статусів визначає допустимі переходи', () => {
  assert.deepEqual(STATUS_ORDER, ['todo', 'in_progress', 'done']);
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
  const { repos, calls } = makeRepos({ projects: { findOwned: async () => null } });
  const service = createTasksService({ repos });
  await assert.rejects(
    () => asUser(() => service.create({ projectId: PROJECT_ID, title: 'x' })),
    (error) => error.status === 404 && error.message === 'Проєкт не знайдено',
  );
  assert.ok(!calls.some(([name]) => name === 'tasks.createWithTags'));
});

test('create: проєкт шукається серед проєктів поточного користувача', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() => service.create({ projectId: PROJECT_ID, title: 'x' }));
  assert.deepEqual(calls[0], ['projects.findOwned', PROJECT_ID, USER_ID]);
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
  const { task } = calls.find(([name]) => name === 'tasks.createWithTags')[1];
  assert.deepEqual(task, { ...baseTask, title: 'Назва' });
});

test('create: передані priority і dueAt зберігаються', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await asUser(() =>
    service.create({
      projectId: PROJECT_ID,
      title: 'x',
      priority: 'high',
      dueAt: '2026-12-31T10:00:00.000Z',
    }),
  );
  const { task } = calls.find(([name]) => name === 'tasks.createWithTags')[1];
  assert.equal(task.priority, 'high');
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

test('create: повертає задачу з репозиторію й логує подію', async () => {
  logLines.length = 0;
  const { repos } = makeRepos();
  const service = createTasksService({ repos });
  const created = await asUser(() => service.create({ projectId: PROJECT_ID, title: 'x' }));
  assert.equal(created.id, 'task-1');
  const line = logLines.find((entry) => entry.msg === 'task_created');
  assert.equal(line.taskId, 'task-1');
  assert.equal(line.userId, USER_ID);
});

test('create: повтор за ключем логується як task_create_replayed', async () => {
  logLines.length = 0;
  const { repos } = makeRepos({
    tasks: { createWithTags: async () => ({ task: { id: 'old' }, replayed: true }) },
  });
  const service = createTasksService({ repos });
  const created = await asUser(() =>
    service.create({ projectId: PROJECT_ID, title: 'x' }, 'key-12345'),
  );
  assert.equal(created.id, 'old');
  assert.ok(
    logLines.some((entry) => entry.msg === 'task_create_replayed' && entry.taskId === 'old'),
  );
  assert.ok(!logLines.some((entry) => entry.msg === 'task_created'));
});

// ---------- changeStatus ----------

const transitions = [];
for (const from of STATUS_ORDER) {
  for (const to of STATUS_ORDER) {
    transitions.push({
      from,
      to,
      allowed: Math.abs(STATUS_ORDER.indexOf(from) - STATUS_ORDER.indexOf(to)) === 1,
    });
  }
}

for (const { from, to, allowed } of transitions) {
  test(`changeStatus: ${from} → ${to} ${allowed ? 'дозволено' : 'заборонено'}`, async () => {
    const { repos, calls } = makeRepos({
      tasks: { findOwned: async () => ({ id: 't1', status: from }) },
    });
    const service = createTasksService({ repos });
    const run = () => asUser(() => service.changeStatus('t1', to));
    if (allowed) {
      const updated = await run();
      assert.deepEqual(updated, { id: 't1', status: to });
      assert.deepEqual(calls.find(([name]) => name === 'tasks.updateStatus')[1], {
        id: 't1',
        ownerId: USER_ID,
        status: to,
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

test('changeStatus: чужа або неіснуюча задача → 404', async () => {
  const { repos, calls } = makeRepos();
  const service = createTasksService({ repos });
  await assert.rejects(
    () => asUser(() => service.changeStatus('t1', 'in_progress')),
    (error) => error.status === 404 && error.message === 'Задачу не знайдено',
  );
  assert.deepEqual(calls[0], ['tasks.findOwned', 't1', USER_ID]);
  assert.ok(!calls.some(([name]) => name === 'tasks.updateStatus'));
});

test('changeStatus: логує перехід', async () => {
  logLines.length = 0;
  const { repos } = makeRepos({
    tasks: { findOwned: async () => ({ id: 't1', status: 'todo' }) },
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

test('list: додає власника до фільтра й повертає результат репозиторію', async () => {
  const { repos, calls } = makeRepos({
    tasks: { list: async () => [{ id: 'a' }] },
  });
  const service = createTasksService({ repos });
  const result = await asUser(() => service.list({ status: 'done', tagId: TAG_A }));
  assert.deepEqual(result, [{ id: 'a' }]);
  const listCall = calls.find(([name]) => name === 'tasks.list');
  assert.equal(listCall, undefined, 'перевизначена заглушка не пише виклики');
});

test('list: фільтр передається разом із ownerId', async () => {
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
  assert.deepEqual(received, { ownerId: USER_ID, status: 'done', tagId: TAG_A });
});

test('list: без користувача → 401', async () => {
  const { repos } = makeRepos();
  const service = createTasksService({ repos });
  await assert.rejects(
    () => asUser(() => service.list({}), null),
    (error) => error.status === 401,
  );
});
