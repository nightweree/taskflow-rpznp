// Одна команда для всіх тестів: БД (контейнер або TEST_DATABASE_URL) → збірка → міграції →
// unit → integration → e2e → прибирання. Код виходу ненульовий, якщо щось упало.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const composeFile = 'docker-compose.test.yml';
const composeUrl = 'postgres://taskflow:taskflow@127.0.0.1:55432/taskflow_test';

const run = (command, args, env = {}) =>
  spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  }).status ?? 1;

let startedContainer = false;
let databaseUrl = process.env.TEST_DATABASE_URL;

function cleanup() {
  if (startedContainer) {
    console.log('\n→ зупиняю тестовий контейнер БД');
    run('docker', ['compose', '-f', composeFile, 'down', '-v']);
    startedContainer = false;
  }
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    cleanup();
    process.exit(130);
  });
}

function fail(message, code = 1) {
  console.error(`\n✖ ${message}`);
  cleanup();
  process.exit(code);
}

if (!databaseUrl) {
  console.log('→ TEST_DATABASE_URL не задано, піднімаю PostgreSQL через docker compose');
  if (run('docker', ['compose', '-f', composeFile, 'up', '-d', '--wait']) !== 0) {
    fail('Не вдалося підняти контейнер. Потрібен Docker або змінна TEST_DATABASE_URL.');
  }
  startedContainer = true;
  databaseUrl = composeUrl;
} else {
  console.log('→ використовую наявну БД із TEST_DATABASE_URL');
}

const env = { TEST_DATABASE_URL: databaseUrl, DATABASE_URL: databaseUrl };

const testsIn = (dir) =>
  readdirSync(resolve(root, dir))
    .filter((file) => file.endsWith('.test.js'))
    .map((file) => resolve(root, dir, file));

const steps = [
  ['збірка', process.execPath, [resolve(root, 'scripts/build.mjs')]],
  ['міграції', process.execPath, [resolve(root, 'scripts/migrate.mjs')]],
  [
    'unit',
    process.execPath,
    ['--test', ...testsIn('test/unit'), ...testsIn('packages/db-resilient/test')],
  ],
  ['integration', process.execPath, ['--test', ...testsIn('test/integration')]],
  ['e2e', process.execPath, ['--test', ...testsIn('test/e2e')]],
];

for (const [name, command, args] of steps) {
  console.log(`\n→ ${name}`);
  if (run(command, args, env) !== 0) fail(`Крок «${name}» не пройдено.`);
}

cleanup();
console.log('\n✔ Усі тести пройдено.');
