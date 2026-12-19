import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../../src/services/password.js';

test('hashPassword: формат scrypt$сіль$ключ і різна сіль щоразу', async () => {
  const first = await hashPassword('secret-pass');
  const second = await hashPassword('secret-pass');
  assert.match(first, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.notEqual(first, second);
});

test('verifyPassword: правильний пароль приймається, неправильний ні', async () => {
  const stored = await hashPassword('secret-pass');
  assert.equal(await verifyPassword('secret-pass', stored), true);
  assert.equal(await verifyPassword('secret-pasS', stored), false);
  assert.equal(await verifyPassword('', stored), false);
});

test('verifyPassword: невідомий формат або порожні частини → false', async () => {
  assert.equal(await verifyPassword('x', 'bcrypt$aa$bb'), false);
  assert.equal(await verifyPassword('x', 'scrypt$$bb'), false);
  assert.equal(await verifyPassword('x', 'scrypt$aa$'), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
});

test('verifyPassword: правильні сіль і ключ під чужою схемою відхиляються', async () => {
  const stored = await hashPassword('secret-pass');
  const [, salt, key] = stored.split('$');
  assert.equal(await verifyPassword('secret-pass', `bcrypt$${salt}$${key}`), false);
  assert.equal(await verifyPassword('secret-pass', `scrypt$${salt}$${key}`), true);
});

test('verifyPassword: хеш із демо-сіда приймає демо-пароль', async () => {
  const stored =
    'scrypt$2f9238028e861578c3faa5885c4628e6$344527dbb570567d91a9eead6bd73b9adfd0b3cd0bc03def26b59231a683e2e2';
  assert.equal(await verifyPassword('demo-pass-1', stored), true);
});
