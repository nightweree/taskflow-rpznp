// Збірка: перевіряє синтаксис усіх файлів у src і копіює їх у dist.
import { cpSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const srcDir = join(root, 'src');
const distDir = join(root, 'dist');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(js|mjs)$/.test(name) ? [full] : [];
  });
}

for (const file of walk(srcDir)) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    console.error(result.stderr);
    process.exit(1);
  }
}

rmSync(distDir, { recursive: true, force: true });
cpSync(srcDir, distDir, { recursive: true });
console.log('Збірку завершено: dist/');
