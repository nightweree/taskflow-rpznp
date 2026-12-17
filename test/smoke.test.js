import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';

test('GET /health відповідає 200 і status ok', async () => {
  const app = buildApp();
  const response = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok' });
  await app.close();
});

test('GET /version повертає sha збірки', async () => {
  const app = buildApp();
  const response = await app.inject({ method: 'GET', url: '/version' });
  assert.equal(response.statusCode, 200);
  assert.equal(typeof response.json().sha, 'string');
  await app.close();
});
