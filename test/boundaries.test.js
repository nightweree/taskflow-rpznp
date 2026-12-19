import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const script = resolve(import.meta.dirname, '..', 'scripts', 'check-boundaries.mjs');

function run(files) {
  const root = mkdtempSync(join(tmpdir(), 'taskflow-boundaries-'));
  try {
    for (const [name, source] of Object.entries(files)) {
      const file = join(root, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    return spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const allowed = {
  'src/routes/routes.js': "export { run } from '../services/service.js';",
  'src/services/service.js': "import { read } from '../repositories/repository.js';",
  'src/repositories/repository.js': "import { query } from '../db/client.js';",
  'src/db/client.js': "import pg from 'pg'; import { config } from '../config/index.js';",
  'src/config/index.js': 'export const config = {};',
};

test('пропускає дозволені напрямки й config', () => {
  const result = run(allowed);
  assert.equal(result.status, 0, result.stderr);
});

test('блокує прямий import забороненого шару', () => {
  const result = run({
    'src/routes/leak.js': "import { read } from '../repositories/repository.js';",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /routes не може імпортувати repositories/);
});

test('блокує заборонений export … from', () => {
  const result = run({
    'src/routes/leak.js': "export { query } from '../db/client.js';",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /routes не може імпортувати db/);
});

test('блокує динамічний import() забороненого шару', () => {
  const result = run({
    'src/services/dynamic.js': "export const load = () => import('../db/client.js');",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /services не може імпортувати db/);
});

test('блокує pg у repositories, зокрема export … from і підшлях', () => {
  const result = run({
    'src/repositories/exported.js': "export { Pool } from 'pg';",
    'src/repositories/subpath.js': "import { Client } from 'pg/lib/client.js';",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /repositories не може імпортувати пакет pg/);
  assert.match(result.stderr, /repositories не може імпортувати пакет pg\/lib\/client\.js/);
});
