// Наскрізний прогін API для DATA_SOURCE=memory|pg. Перевіряє сценарії spec Завдання 2.
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { createContainer } from '../src/container.js';
import { setLogSink } from '../src/logger/index.js';

const logs = [];
setLogSink((line) => logs.push(JSON.parse(line)));

const { services, close } = await createContainer(config);
const app = buildApp({ services, config });

let token = null;
let step = 0;
const ok = (name) => console.log(`ok ${++step} - ${name}`);
const stamp = Date.now();
const emailOwner = `flow-owner-${stamp}@taskflow.dev`;
const emailMember = `flow-member-${stamp}@taskflow.dev`;
const emailOutsider = `flow-outsider-${stamp}@taskflow.dev`;
const password = 'flow-pass-1';

async function call(method, url, { body, headers = {}, auth = token } = {}) {
  const response = await app.inject({
    method,
    url,
    payload: body,
    headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...headers },
  });
  return {
    status: response.statusCode,
    headers: response.headers,
    json: response.body ? JSON.parse(response.body) : null,
  };
}

async function registerAndLogin(email) {
  let r = await call('POST', '/auth/register', { body: { email, password } });
  assert.equal(r.status, 201);
  const id = r.json.id;
  r = await call('POST', '/auth/login', { body: { email, password } });
  assert.equal(r.status, 200);
  return { token: r.json.token, id };
}

async function createTask(body, headers = {}) {
  return call('POST', '/tasks', { body, headers });
}

async function patchStatus(id, status, auth = token) {
  return call('PATCH', `/tasks/${id}/status`, { body: { status }, auth });
}

try {
  let r = await call('POST', '/auth/register', { body: { email: emailOwner, password } });
  assert.equal(r.status, 201);
  assert.equal(r.json.password_hash ?? r.json.passwordHash, undefined, 'B6: хеш не у відповіді');
  const ownerId = r.json.id;
  ok('реєстрація власника → 201, без хеша');

  r = await call('POST', '/auth/register', { body: { email: emailOwner, password } });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'EMAIL_TAKEN');
  ok('повторна реєстрація → 409 EMAIL_TAKEN');

  r = await call('POST', '/auth/login', { body: { email: emailOwner, password: 'wrong-pass-1' } });
  assert.equal(r.status, 401);
  ok('невірний пароль → 401');

  r = await call('POST', '/auth/login', { body: { email: emailOwner, password } });
  assert.equal(r.status, 200);
  token = r.json.token;
  const ownerToken = token;
  ok('логін власника → JWT');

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
  ok('проєкт: створити + список власних');

  r = await call('POST', '/tags', { body: { name: 'flow' } });
  assert.equal(r.status, 201);
  const tagId = r.json.id;
  r = await call('POST', '/tags', { body: { name: 'flow' } });
  assert.equal(r.status, 409);
  r = await call('GET', '/tags');
  assert.ok(r.json.some((tag) => tag.id === tagId));
  ok('теги: створити, дубль → 409, список');

  const member = await registerAndLogin(emailMember);
  token = member.token;
  const memberToken = token;
  const memberId = member.id;
  const memberMe = await call('GET', '/projects');
  assert.equal(memberMe.status, 200);
  assert.ok(!memberMe.json.some((project) => project.id === projectId));
  ok('новий користувач не бачить чужий проєкт');

  token = ownerToken;
  r = await call('POST', `/projects/${projectId}/members`, {
    body: { email: 'nobody@taskflow.dev' },
  });
  assert.equal(r.status, 404);
  r = await createTask({
    projectId,
    title: 'Не можна призначити сторонньому',
    assigneeId: memberId,
  });
  assert.equal(r.status, 400);
  ok('невідомий користувач → 404; призначення не учаснику → 400');

  r = await call('POST', `/projects/${projectId}/members`, { body: { email: emailMember } });
  assert.equal(r.status, 201);
  assert.equal(r.json.id, memberId);
  r = await call('POST', `/projects/${projectId}/members`, { body: { email: emailMember } });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'ALREADY_MEMBER');
  r = await call('GET', `/projects/${projectId}/members`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.map((m) => m.email).sort(), [emailMember, emailOwner].sort());
  ok('власник додає учасника; дубль → 409; список учасників');

  token = memberToken;
  r = await call('GET', '/projects');
  assert.ok(r.json.some((project) => project.id === projectId));
  r = await createTask({
    projectId,
    title: 'Задача від учасника',
    assigneeId: ownerId,
    priority: 3,
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.assigneeId, ownerId);
  assert.equal(r.json.priority, 3);
  const memberTaskId = r.json.id;
  token = ownerToken;
  r = await call('GET', `/tasks?projectId=${projectId}`);
  assert.ok(r.json.some((task) => task.id === memberTaskId));
  ok('учасник бачить спільний проєкт і створює задачу з виконавцем');

  const key = `key-${Date.now()}-aaaa`;
  const taskBody = {
    projectId,
    title: 'Перша',
    assigneeId: memberId,
    priority: 1,
    tagIds: [tagId],
  };
  r = await call('POST', '/tasks', { body: taskBody, headers: { 'idempotency-key': key } });
  assert.equal(r.status, 201);
  assert.equal(r.json.status, 'todo');
  assert.equal(r.json.priority, 1);
  assert.equal(r.json.assigneeId, memberId);
  assert.equal(r.json.tags.length, 1);
  const taskId = r.json.id;
  const replay = await call('POST', '/tasks', {
    body: taskBody,
    headers: { 'idempotency-key': key },
  });
  assert.equal(replay.status, 201);
  assert.equal(replay.json.id, taskId, 'B4: той самий id');
  r = await patchStatus(taskId, 'in_progress');
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'in_progress');
  const replayAfterChange = await call('POST', '/tasks', {
    body: taskBody,
    headers: { 'idempotency-key': key },
  });
  assert.equal(replayAfterChange.status, 201);
  assert.equal(replayAfterChange.json.id, taskId);
  assert.equal(replayAfterChange.json.status, 'todo', 'B4: знімок першої відповіді');
  r = await call('POST', '/tasks', {
    body: { ...taskBody, title: 'Інша' },
    headers: { 'idempotency-key': key },
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'IDEMPOTENCY_KEY_REUSED');
  r = await call('GET', `/tasks?projectId=${projectId}`);
  assert.equal(r.json.filter((task) => task.title === 'Перша').length, 1, 'B4: без дубля');
  ok('задача з тегами, виконавцем і пріоритетом; ідемпотентність → той самий знімок');

  r = await createTask({ projectId, title: 'Пріоритет за замовчуванням' });
  assert.equal(r.status, 201);
  assert.equal(r.json.priority, 2);
  assert.equal(r.json.assigneeId, null);
  const defaultTaskId = r.json.id;
  r = await createTask({ projectId, title: 'Поганий пріоритет', priority: 0 });
  assert.equal(r.status, 400);
  ok('priority: 1–3, за замовчуванням 2; 0 → 400');

  r = await patchStatus(defaultTaskId, 'review');
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'INVALID_STATUS_TRANSITION');
  for (const status of ['in_progress', 'review', 'in_progress', 'review', 'done']) {
    r = await patchStatus(defaultTaskId, status);
    assert.equal(r.status, 200);
    assert.equal(r.json.status, status);
  }
  r = await patchStatus(defaultTaskId, 'cancelled');
  assert.equal(r.status, 409);
  ok('п’ять статусів: todo → in_progress → review → in_progress → review → done; done кінцевий');

  r = await createTask({ projectId, title: 'Скасована' });
  const cancelledTaskId = r.json.id;
  r = await patchStatus(cancelledTaskId, 'cancelled');
  assert.equal(r.status, 200);
  r = await patchStatus(cancelledTaskId, 'in_progress');
  assert.equal(r.status, 409);
  ok('todo → cancelled; cancelled кінцевий');

  r = await call('GET', `/tasks?projectId=${projectId}&status=in_progress&tagId=${tagId}`);
  assert.ok(r.json.some((task) => task.id === taskId));
  r = await call('GET', `/tasks?projectId=${projectId}&status=done`);
  assert.ok(r.json.some((task) => task.id === defaultTaskId));
  r = await call('GET', '/tasks?status=bogus');
  assert.equal(r.status, 400);
  ok('фільтр задач за проєктом, статусом і тегом');

  r = await call('POST', '/projects', { body: { name: 'Progress' } });
  const progressProjectId = r.json.id;
  const progressTaskIds = [];
  for (let i = 0; i < 5; i += 1) {
    r = await createTask({ projectId: progressProjectId, title: `P${i + 1}` });
    assert.equal(r.status, 201);
    progressTaskIds.push(r.json.id);
  }
  for (let i = 0; i < 3; i += 1) {
    for (const status of ['in_progress', 'review', 'done']) {
      r = await patchStatus(progressTaskIds[i], status);
      assert.equal(r.status, 200);
    }
  }
  r = await patchStatus(progressTaskIds[3], 'in_progress');
  assert.equal(r.status, 200);
  r = await createTask({ projectId: progressProjectId, title: 'P-cancelled' });
  const progressCancelledId = r.json.id;
  r = await patchStatus(progressCancelledId, 'cancelled');
  assert.equal(r.status, 200);
  r = await call('GET', `/projects/${progressProjectId}/progress`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { done: 3, total: 5, percent: 60, cancelled: 1 });
  ok('прогрес: 3 із 5 (60%), скасовані окремо');

  const outsider = await registerAndLogin(emailOutsider);
  token = outsider.token;
  const outsiderToken = token;
  r = await call('GET', '/projects');
  assert.ok(!r.json.some((project) => project.id === projectId));
  r = await call('GET', `/tasks?projectId=${projectId}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.length, 0);
  r = await call('GET', `/projects/${projectId}/members`);
  assert.equal(r.status, 404);
  r = await call('GET', `/projects/${projectId}/progress`);
  assert.equal(r.status, 404);
  r = await call('POST', `/projects/${projectId}/members`, { body: { email: emailOwner } });
  assert.equal(r.status, 404);
  r = await createTask({ projectId, title: 'Чужа задача' });
  assert.equal(r.status, 404);
  r = await patchStatus(taskId, 'review', outsiderToken);
  assert.equal(r.status, 404);
  r = await call('DELETE', `/projects/${projectId}`, { auth: outsiderToken });
  assert.equal(r.status, 404);
  token = ownerToken;
  ok('сторонній не бачить і не змінює чужий проєкт, учасників, задачі чи прогрес');

  const pid = `proc-flow-${Date.now()}`;
  const before = logs.length;
  r = await call('GET', `/tasks?projectId=${projectId}`, { headers: { 'x-process-id': pid } });
  assert.equal(r.status, 200);
  const requestLogs = logs.slice(before);
  assert.equal(r.headers['x-process-id'], pid);
  assert.ok(requestLogs.length >= 1);
  assert.ok(
    requestLogs.every((line) => line.processId === pid),
    'B2: усі логи запиту мають pid',
  );
  assert.ok(requestLogs.some((line) => line.msg === 'http_request'));
  assert.ok(requestLogs.some((line) => line.userId === ownerId));
  assert.ok(logs.every((line) => typeof line.processId === 'string' && line.processId.length > 0));
  assert.ok(!JSON.stringify(logs).includes('scrypt$'), 'B6: хеш не в логах');
  if (config.dataSource === 'pg') {
    const reads = requestLogs.filter(
      (line) => line.msg === 'db_query_started' && String(line.op).startsWith('read:'),
    );
    assert.equal(reads.length, 1, 'B7: список задач із тегами — один SELECT');
    assert.ok(requestLogs.some((line) => line.msg === 'db_query_result' && line.rowCount >= 1));
  }
  ok('логи: один processId на запит, userId, операції БД і результат; N+1 немає');

  r = await call('PATCH', `/tasks/${taskId}/status`, { body: { status: 'review' } });
  assert.equal(r.status, 200);
  r = await call('DELETE', `/projects/${projectId}`);
  assert.equal(r.status, 204);
  r = await call('GET', `/tasks?projectId=${projectId}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.length, 0);
  r = await call('GET', `/projects/${projectId}/progress`);
  assert.equal(r.status, 404);
  r = await call('DELETE', `/projects/${projectId}`);
  assert.equal(r.status, 404);
  r = await call('DELETE', `/projects/${progressProjectId}`);
  assert.equal(r.status, 204);
  ok('видалення проєкту прибирає задачі, учасників і прогрес; повторне → 404');

  console.log(`\nПрогін завершено: джерело даних = ${config.dataSource}, кроків: ${step}`);
} catch (error) {
  console.error(`\nНЕ ПРОЙДЕНО на кроці ${step + 1}:`, error.message);
  process.exitCode = 1;
} finally {
  await app.close();
  await close();
}
