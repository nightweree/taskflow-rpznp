import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { createContainer } from '../src/container.js';

async function makeApp() {
  const { services } = await createContainer({ ...config, dataSource: 'memory' });
  return buildApp({ services, config });
}

test('GET /health відповідає 200 і status ok', async () => {
  const app = await makeApp();
  const response = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok' });
  await app.close();
});

test('GET /version повертає sha збірки', async () => {
  const app = await makeApp();
  const response = await app.inject({ method: 'GET', url: '/version' });
  assert.equal(response.statusCode, 200);
  assert.equal(typeof response.json().sha, 'string');
  await app.close();
});
