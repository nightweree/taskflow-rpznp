// Перевіряє перший рядок повідомлення коміту за Conventional Commits.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('Використання: node scripts/check-commit-msg.mjs <файл повідомлення>');
  process.exit(2);
}

const firstLine = readFileSync(file, 'utf8').split('\n')[0].trim();
const pattern =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9-]+\))?!?: .{1,72}$/;

if (firstLine.startsWith('Merge ') || firstLine.startsWith('Revert "')) process.exit(0);

if (!pattern.test(firstLine)) {
  console.error(`Повідомлення коміту не за Conventional Commits: "${firstLine}"`);
  console.error('Приклад: feat(routes): add health endpoint');
  process.exit(1);
}
