import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';
import { config } from '../../src/config/index.js';
import { DataSourceUnavailableError } from '../../src/errors/index.js';
import { client, startServer, withPool } from './helpers.js';

let server;

before(async () => {
  server = await startServer();
});

after(async () => {
  await server.stop();
});

test('сценарій користувача через реальний HTTP і PostgreSQL', async () => {
  const api = client(server.baseUrl);
  await api.registerAndLogin('journey');

  const project = (await api.call('POST', '/projects', { body: { name: 'Інтеграція' } })).json;
  const tag = (await api.call('POST', '/tags', { body: { name: 'api' } })).json;
  const created = await api.call('POST', '/tasks', {
    body: { projectId: project.id, title: 'Задача', priority: 1, tagIds: [tag.id] },
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.json.tags, [{ id: tag.id, name: 'api' }]);

  const moved = await api.call('PATCH', `/tasks/${created.json.id}/status`, {
    body: { status: 'in_progress' },
  });
  assert.equal(moved.json.status, 'in_progress');

  const filtered = await api.call(
    'GET',
    `/tasks?projectId=${project.id}&status=in_progress&tagId=${tag.id}`,
  );
  assert.deepEqual(
    filtered.json.map((task) => task.id),
    [created.json.id],
  );
});

test('паралельні POST /tasks з одним Idempotency-Key створюють одну задачу', async () => {
  const api = client(server.baseUrl);
  await api.registerAndLogin('race');
  const project = (await api.call('POST', '/projects', { body: { name: 'Гонка' } })).json;
  const key = `race-key-${Date.now()}`;
  const body = { projectId: project.id, title: 'Одна' };

  const responses = await Promise.all(
    Array.from({ length: 10 }, () =>
      api.call('POST', '/tasks', { body, headers: { 'idempotency-key': key } }),
    ),
  );

  assert.ok(responses.every((response) => response.status === 201));
  assert.equal(new Set(responses.map((response) => response.json.id)).size, 1);
  const count = await withPool((pool) =>
    pool.query('SELECT count(*)::int AS n FROM tasks WHERE project_id = $1', [project.id]),
  );
  assert.equal(count.rows[0].n, 1);
});

test('той самий ключ в іншого користувача не конфліктує', async () => {
  const first = client(server.baseUrl);
  const second = client(server.baseUrl);
  await first.registerAndLogin('idem-a');
  await second.registerAndLogin('idem-b');
  const key = `shared-key-${Date.now()}`;
  const projectA = (await first.call('POST', '/projects', { body: { name: 'A' } })).json;
  const projectB = (await second.call('POST', '/projects', { body: { name: 'B' } })).json;

  const a = await first.call('POST', '/tasks', {
    body: { projectId: projectA.id, title: 'x' },
    headers: { 'idempotency-key': key },
  });
  const b = await second.call('POST', '/tasks', {
    body: { projectId: projectB.id, title: 'x' },
    headers: { 'idempotency-key': key },
  });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.notEqual(a.json.id, b.json.id);
});

test('видалення проєкту каскадом прибирає задачі й зв’язки з тегами', async () => {
  const api = client(server.baseUrl);
  await api.registerAndLogin('cascade');
  const project = (await api.call('POST', '/projects', { body: { name: 'Каскад' } })).json;
  const tag = (await api.call('POST', '/tags', { body: { name: 'c' } })).json;
  const task = (
    await api.call('POST', '/tasks', {
      body: { projectId: project.id, title: 'x', tagIds: [tag.id] },
    })
  ).json;

  assert.equal((await api.call('DELETE', `/projects/${project.id}`)).status, 204);

  await withPool(async (pool) => {
    const tasks = await pool.query('SELECT 1 FROM tasks WHERE id = $1', [task.id]);
    const links = await pool.query('SELECT 1 FROM task_tags WHERE task_id = $1', [task.id]);
    const tags = await pool.query('SELECT 1 FROM tags WHERE id = $1', [tag.id]);
    assert.equal(tasks.rowCount, 0);
    assert.equal(links.rowCount, 0);
    assert.equal(tags.rowCount, 1, 'сам тег лишається');
  });
});

test('email унікальний без урахування регістру', async () => {
  const api = client(server.baseUrl);
  const email = `Case-${Date.now()}@Taskflow.dev`;
  const first = await api.call('POST', '/auth/register', {
    body: { email, password: 'integration-pass-1' },
  });
  const second = await api.call('POST', '/auth/register', {
    body: { email: email.toLowerCase(), password: 'integration-pass-1' },
  });
  assert.equal(first.status, 201);
  assert.equal(second.status, 409);
  assert.equal(second.json.error.code, 'EMAIL_TAKEN');
});

test('тег унікальний у межах користувача, але різні користувачі можуть мати однакові', async () => {
  const first = client(server.baseUrl);
  const second = client(server.baseUrl);
  await first.registerAndLogin('tag-a');
  await second.registerAndLogin('tag-b');
  assert.equal((await first.call('POST', '/tags', { body: { name: 'спільний' } })).status, 201);
  assert.equal((await first.call('POST', '/tags', { body: { name: 'спільний' } })).status, 409);
  assert.equal((await second.call('POST', '/tags', { body: { name: 'спільний' } })).status, 201);
});

test('чужі дані недоступні: проєкт, задача, тег', async () => {
  const owner = client(server.baseUrl);
  const stranger = client(server.baseUrl);
  await owner.registerAndLogin('owner');
  await stranger.registerAndLogin('stranger');
  const project = (await owner.call('POST', '/projects', { body: { name: 'Моє' } })).json;
  const tag = (await owner.call('POST', '/tags', { body: { name: 'моє' } })).json;
  const task = (await owner.call('POST', '/tasks', { body: { projectId: project.id, title: 'x' } }))
    .json;

  assert.equal(
    (await stranger.call('POST', '/tasks', { body: { projectId: project.id, title: 'y' } })).status,
    404,
  );
  const ownProject = (await stranger.call('POST', '/projects', { body: { name: 'Своє' } })).json;
  assert.equal(
    (
      await stranger.call('POST', '/tasks', {
        body: { projectId: ownProject.id, title: 'y', tagIds: [tag.id] },
      })
    ).status,
    404,
  );
  assert.equal(
    (await stranger.call('PATCH', `/tasks/${task.id}/status`, { body: { status: 'in_progress' } }))
      .status,
    404,
  );
  assert.equal((await stranger.call('DELETE', `/projects/${project.id}`)).status, 404);
  assert.deepEqual((await stranger.call('GET', '/tasks')).json, []);
});

test('токен: підроблений або відсутній → 401 у єдиному форматі', async () => {
  const api = client(server.baseUrl);
  const anonymous = await api.call('GET', '/projects');
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.json.error.code, 'UNAUTHORIZED');
  assert.equal(typeof anonymous.json.error.processId, 'string');

  api.setToken('aaa.bbb.ccc');
  assert.equal((await api.call('GET', '/projects')).status, 401);
});

test('processId з заголовка повертається у відповіді та в тілі помилки', async () => {
  const api = client(server.baseUrl);
  const response = await api.call('GET', '/projects', {
    headers: { 'x-process-id': 'integration-proc-0001' },
  });
  assert.equal(response.headers.get('x-process-id'), 'integration-proc-0001');
  assert.equal(response.json.error.processId, 'integration-proc-0001');
});

test('недоступна БД на старті → сервер не піднімається (fail fast)', async () => {
  await assert.rejects(
    () => startServer({ databaseUrl: 'postgres://x:x@127.0.0.1:1/x' }),
    (error) => error.code === 'ECONNREFUSED',
  );
});

test('E9: /health — 200 з робочою БД; збій перевірки готовності → 503', async () => {
  const up = await startServer();
  try {
    assert.equal((await fetch(`${up.baseUrl}/health`)).status, 200);
  } finally {
    await up.stop();
  }
  // Після старту пул уже підключений; імітуємо збій readiness-перевірки через сервіс health,
  // щоб перевірити саме глобальний error handler і контракт 503.
  const app = buildApp({
    services: {
      health: {
        async check() {
          throw new DataSourceUnavailableError();
        },
      },
    },
    config,
  });
  try {
    const response = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(response.statusCode, 503);
    assert.equal(response.json().error.code, 'DATA_SOURCE_UNAVAILABLE');
  } finally {
    await app.close();
  }
});

test('пагінація GET /tasks: limit/offset, стабільний порядок, теги лише на сторінці (D7)', async () => {
  const api = client(server.baseUrl);
  await api.registerAndLogin('paging');
  const project = (await api.call('POST', '/projects', { body: { name: 'Сторінки' } })).json;
  const tag = (await api.call('POST', '/tags', { body: { name: 'p' } })).json;
  for (let i = 0; i < 5; i += 1) {
    await api.call('POST', '/tasks', {
      body: { projectId: project.id, title: `Задача ${i}`, tagIds: [tag.id] },
    });
  }
  const all = (await api.call('GET', '/tasks')).json;
  assert.equal(all.length, 5);

  const first = (await api.call('GET', '/tasks?limit=2')).json;
  const second = (await api.call('GET', '/tasks?limit=2&offset=2')).json;
  const third = (await api.call('GET', '/tasks?limit=2&offset=4')).json;
  assert.deepEqual(
    [...first, ...second, ...third].map((task) => task.id),
    all.map((task) => task.id),
  );
  assert.deepEqual(first[0].tags, [{ id: tag.id, name: 'p' }]);

  assert.equal((await api.call('GET', '/tasks?limit=0')).status, 400);
  assert.equal((await api.call('GET', '/tasks?limit=201')).status, 400);
  assert.equal((await api.call('GET', '/tasks?offset=-1')).status, 400);
});
