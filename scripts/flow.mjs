// Наскрізний прогін API (критерії B1–B7 spec завдання 2). Джерело даних: DATA_SOURCE=memory|pg.
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { createContainer } from '../src/container.js';
import { setLogSink } from '../src/logger/index.js';

const logs = [];
setLogSink((line) => logs.push(JSON.parse(line)));

const { services, close } = await createContainer(config);
const app = buildApp({ services, config });

const email = `flow-${Date.now()}@taskflow.dev`;
let token = null;

async function call(method, url, { body, headers = {} } = {}) {
  const response = await app.inject({
    method,
    url,
    payload: body,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  });
  const text = response.body;
  return {
    status: response.statusCode,
    headers: response.headers,
    json: text ? JSON.parse(text) : null,
  };
}

let step = 0;
const ok = (name) => console.log(`ok ${++step} - ${name}`);

try {
  let r = await call('POST', '/auth/register', { body: { email, password: 'flow-pass-1' } });
  assert.equal(r.status, 201);
  assert.equal(r.json.password_hash ?? r.json.passwordHash, undefined, 'B6: хеш не у відповіді');
  ok('реєстрація → 201, без хеша');

  r = await call('POST', '/auth/register', { body: { email, password: 'flow-pass-1' } });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'EMAIL_TAKEN');
  ok('повторна реєстрація → 409');

  r = await call('POST', '/auth/login', { body: { email, password: 'wrong-pass-1' } });
  assert.equal(r.status, 401);
  ok('невірний пароль → 401');

  r = await call('POST', '/auth/login', { body: { email, password: 'flow-pass-1' } });
  assert.equal(r.status, 200);
  token = r.json.token;
  ok('логін → токен');

  r = await call('POST', '/auth/register', { body: { email: 'bad', password: '1' } });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, 'VALIDATION');
  ok('помилка схеми → 400 у єдиному форматі');

  const savedToken = token;
  token = null;
  r = await call('GET', '/projects');
  assert.equal(r.status, 401);
  token = savedToken;
  ok('без токена → 401');

  r = await call('POST', '/projects', { body: { name: 'Flow' } });
  assert.equal(r.status, 201);
  const projectId = r.json.id;
  r = await call('GET', '/projects');
  assert.ok(r.json.some((project) => project.id === projectId));
  ok('проєкт: створити + список');

  r = await call('POST', '/tags', { body: { name: 'flow' } });
  assert.equal(r.status, 201);
  const tagId = r.json.id;
  r = await call('POST', '/tags', { body: { name: 'flow' } });
  assert.equal(r.status, 409);
  r = await call('GET', '/tags');
  assert.equal(r.json.length, 1);
  ok('теги: створити, дубль → 409, список');

  const key = `key-${Date.now()}-aaaa`;
  const taskBody = { projectId, title: 'Перша', priority: 'high', tagIds: [tagId] };
  r = await call('POST', '/tasks', { body: taskBody, headers: { 'idempotency-key': key } });
  assert.equal(r.status, 201);
  assert.equal(r.json.tags.length, 1);
  const taskId = r.json.id;
  const replay = await call('POST', '/tasks', {
    body: taskBody,
    headers: { 'idempotency-key': key },
  });
  assert.equal(replay.status, 201);
  assert.equal(replay.json.id, taskId, 'B4: той самий id');
  r = await call('GET', '/tasks');
  assert.equal(r.json.filter((task) => task.title === 'Перша').length, 1, 'B4: без дубля');
  r = await call('POST', '/tasks', {
    body: { ...taskBody, title: 'Інша' },
    headers: { 'idempotency-key': key },
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'IDEMPOTENCY_KEY_REUSED');
  ok('задача: створення з тегами + ідемпотентність (B4)');

  r = await call('POST', '/tasks', {
    body: { projectId: '99999999-9999-4999-8999-999999999999', title: 'X' },
  });
  assert.equal(r.status, 404);
  ok('задача у чужому/неіснуючому проєкті → 404');

  r = await call('PATCH', `/tasks/${taskId}/status`, { body: { status: 'done' } });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'INVALID_STATUS_TRANSITION');
  r = await call('PATCH', `/tasks/${taskId}/status`, { body: { status: 'in_progress' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'in_progress');
  ok('статус: недопустимий перехід → 409, допустимий → 200');

  r = await call('GET', `/tasks?projectId=${projectId}&status=in_progress&tagId=${tagId}`);
  assert.equal(r.json.length, 1);
  r = await call('GET', `/tasks?projectId=${projectId}&status=done`);
  assert.equal(r.json.length, 0);
  r = await call('GET', '/tasks?status=bogus');
  assert.equal(r.status, 400);
  ok('фільтр задач');

  r = await call('DELETE', `/projects/${projectId}`);
  assert.equal(r.status, 204);
  r = await call('GET', '/tasks');
  assert.equal(r.json.filter((task) => task.projectId === projectId).length, 0);
  r = await call('DELETE', `/projects/${projectId}`);
  assert.equal(r.status, 404);
  ok('видалення проєкту прибирає задачі; повторне → 404');

  // Ізоляція даних між користувачами (чужий проєкт, тег, задача).
  const ownerToken = token;
  const strangerEmail = `stranger-${Date.now()}@taskflow.dev`;
  await call('POST', '/auth/register', { body: { email: strangerEmail, password: 'flow-pass-2' } });
  r = await call('POST', '/auth/login', {
    body: { email: strangerEmail, password: 'flow-pass-2' },
  });
  token = r.json.token;
  r = await call('POST', '/projects', { body: { name: 'Чужий' } });
  const strangerProject = r.json.id;
  r = await call('POST', '/tasks', {
    body: { projectId: strangerProject, title: 'Моя', tagIds: [tagId] },
  });
  assert.equal(r.status, 404, 'чужий тег недоступний');
  r = await call('POST', '/tasks', { body: { projectId: strangerProject, title: 'Моя' } });
  const strangerTask = r.json.id;
  token = ownerToken;
  r = await call('PATCH', `/tasks/${strangerTask}/status`, { body: { status: 'in_progress' } });
  assert.equal(r.status, 404, 'чужа задача недоступна');
  r = await call('DELETE', `/projects/${strangerProject}`);
  assert.equal(r.status, 404, 'чужий проєкт не видаляється');
  r = await call('GET', '/tasks');
  assert.ok(
    r.json.every((task) => task.id !== strangerTask),
    'чужі задачі не у списку',
  );
  ok('ізоляція користувачів: чужий проєкт, тег і задача → 404');

  r = await call('GET', '/health', { headers: { 'x-process-id': 'proc-flow-12345' } });
  assert.equal(r.headers['x-process-id'], 'proc-flow-12345');
  const forProcess = logs.filter((line) => line.processId === 'proc-flow-12345');
  assert.ok(forProcess.length >= 1);
  assert.ok(logs.every((line) => typeof line.processId === 'string' && line.processId.length > 0));
  assert.ok(!JSON.stringify(logs).includes('scrypt$'), 'B6: хеш не в логах');
  ok('логи: у кожного рядка processId, x-process-id у відповіді (B2)');

  console.log(`\nПрогін завершено: джерело даних = ${config.dataSource}, кроків: ${step}`);
} catch (error) {
  console.error(`\nНЕ ПРОЙДЕНО на кроці ${step + 1}:`, error.message);
  process.exitCode = 1;
} finally {
  await app.close();
  await close();
}
