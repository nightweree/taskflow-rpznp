import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..', '..');
const SECRET = 'e2e-secret-value';
const SHA = 'e2e-sha-0123456789';

function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

function startProcess(env) {
  const child = spawn(process.execPath, ['dist/server.js'], {
    cwd: root,
    env: { PATH: process.env.PATH, ...env },
  });
  const lines = [];
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split('\n');
    buffer = parts.pop();
    for (const part of parts) if (part.trim()) lines.push(JSON.parse(part));
  });
  const stderr = [];
  child.stderr.on('data', (chunk) => stderr.push(String(chunk)));
  const exited = new Promise((resolveExit) =>
    child.once('exit', (code, signal) => resolveExit({ code, signal })),
  );
  return { child, lines, stderr, exited };
}

async function waitFor(predicate, label, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Не дочекались: ${label}`);
}

let proc;
let baseUrl;

before(async () => {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  proc = startProcess({
    NODE_ENV: 'production',
    PORT: String(port),
    HOST: '127.0.0.1',
    DATA_SOURCE: 'pg',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: SECRET,
    GIT_SHA: SHA,
  });
  await waitFor(() => proc.lines.some((line) => line.msg === 'server_started'), 'server_started');
});

after(async () => {
  proc.child.kill('SIGTERM');
  const result = await proc.exited;
  assert.ok(
    result.code === 0 || result.signal === 'SIGTERM',
    'сервер завершується на SIGTERM (код 0 або сигнал)',
  );
});

async function http(method, path, { token, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    json: text ? JSON.parse(text) : null,
  };
}

test('зібраний dist/server.js: /version віддає SHA збірки', async () => {
  const response = await http('GET', '/version');
  assert.equal(response.status, 200);
  assert.equal(response.json.sha, SHA);
});

test('Render: /version бере RENDER_GIT_COMMIT, якщо ARG образу лишився unknown', async () => {
  const port = await freePort();
  const rendered = startProcess({
    NODE_ENV: 'production',
    PORT: String(port),
    HOST: '127.0.0.1',
    DATA_SOURCE: 'pg',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: SECRET,
    GIT_SHA: 'unknown',
    RENDER_GIT_COMMIT: 'render-commit-sha-0123456789',
  });
  try {
    await waitFor(
      () => rendered.lines.some((line) => line.msg === 'server_started'),
      'Render-процес server_started',
    );
    const response = await fetch(`http://127.0.0.1:${port}/version`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { sha: 'render-commit-sha-0123456789' });
  } finally {
    rendered.child.kill('SIGTERM');
    await rendered.exited;
  }
});

test('production без DATA_SOURCE типово працює з PostgreSQL, а не memory', async () => {
  const port = await freePort();
  const production = startProcess({
    NODE_ENV: 'production',
    PORT: String(port),
    HOST: '127.0.0.1',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: SECRET,
  });
  try {
    await waitFor(
      () => production.lines.some((line) => line.msg === 'server_started'),
      'production server_started',
    );
    const started = production.lines.find((line) => line.msg === 'server_started');
    assert.equal(started.dataSource, 'pg');
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(response.status, 200);
  } finally {
    production.child.kill('SIGTERM');
    await production.exited;
  }
});

test('повний шлях користувача на окремому процесі з PostgreSQL', async () => {
  const email = `e2e-${Date.now()}@taskflow.dev`;
  const password = 'e2e-password-1';
  assert.equal((await http('POST', '/auth/register', { body: { email, password } })).status, 201);
  const login = await http('POST', '/auth/login', { body: { email, password } });
  const token = login.json.token;

  const project = (await http('POST', '/projects', { token, body: { name: 'E2E' } })).json;
  const tag = (await http('POST', '/tags', { token, body: { name: 'e2e' } })).json;
  const key = `e2e-key-${Date.now()}`;
  const payload = { projectId: project.id, title: 'Наскрізна', tagIds: [tag.id] };
  const first = await http('POST', '/tasks', {
    token,
    body: payload,
    headers: { 'idempotency-key': key },
  });
  const replay = await http('POST', '/tasks', {
    token,
    body: payload,
    headers: { 'idempotency-key': key },
  });
  assert.equal(first.status, 201);
  assert.equal(replay.json.id, first.json.id);

  assert.equal(
    (await http('PATCH', `/tasks/${first.json.id}/status`, { token, body: { status: 'done' } }))
      .status,
    409,
  );
  const moved = await http('PATCH', `/tasks/${first.json.id}/status`, {
    token,
    body: { status: 'in_progress' },
  });
  assert.equal(moved.json.status, 'in_progress');

  const list = await http('GET', `/tasks?projectId=${project.id}`, { token });
  assert.equal(list.json.length, 1);
  assert.equal((await http('DELETE', `/projects/${project.id}`, { token })).status, 204);
  assert.deepEqual((await http('GET', `/tasks?projectId=${project.id}`, { token })).json, []);
});

test('той самий processId у відповіді, у тілі помилки й у логах процесу', async () => {
  const processId = `e2e-proc-${Date.now()}`;
  const response = await http('GET', '/projects', { headers: { 'x-process-id': processId } });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('x-process-id'), processId);
  assert.equal(response.json.error.processId, processId);

  await waitFor(
    () => proc.lines.filter((line) => line.processId === processId).length >= 2,
    'логи запиту',
  );
  const messages = proc.lines.filter((line) => line.processId === processId).map((l) => l.msg);
  assert.ok(messages.includes('request_failed'));
  assert.ok(messages.includes('http_request'));
});

test('у production без JWT_SECRET процес не стартує', async () => {
  const failing = startProcess({
    NODE_ENV: 'production',
    PORT: String(await freePort()),
    DATA_SOURCE: 'memory',
  });
  const { code } = await failing.exited;
  assert.notEqual(code, 0);
  assert.match(failing.stderr.join(''), /JWT_SECRET/);
});
