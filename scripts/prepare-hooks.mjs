// Вмикає git-hooks лише в git-клоні, де є Git. У контейнері це не потрібно.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');

if (!existsSync(resolve(root, '.git'))) {
  console.log('Git metadata not found; skipping hooks setup.');
  process.exit(0);
}

const result = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], {
  cwd: root,
  stdio: 'inherit',
});

if (result.error?.code === 'ENOENT') {
  console.log('git not found; skipping hooks setup.');
  process.exit(0);
}

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
