// E12: під час blue-green стара версія працює на новій схемі, тож міграції лише розширюють.
// Перевіряє правила migrations/README.md до мерджу (npm run check, CI).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const stripComments = (sql) => sql.replace(/--.*$/gm, '');

export function checkMigration(phase, sql) {
  const text = stripComments(sql);
  const problems = [];
  if (phase === 'schema') {
    if (/\bDROP\b/i.test(text)) problems.push('DROP ламає стару версію (лише expand)');
    if (/\bRENAME\b/i.test(text)) problems.push('RENAME ламає стару версію (лише expand)');
    if (/ALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE\b/i.test(text))
      problems.push('зміна типу колонки переписує таблицю під блокуванням');
    if (/SET\s+NOT\s+NULL/i.test(text))
      problems.push('SET NOT NULL на наявній колонці сканує таблицю під блокуванням');
    const created = new Set(
      [...text.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)/gi)].map((m) =>
        m[1].toLowerCase(),
      ),
    );
    for (const m of text.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\b[^;]*?\bON\s+(\w+)/gi)) {
      if (!created.has(m[1].toLowerCase()))
        problems.push(`індекс на наявній таблиці ${m[1]} — у migrations/index/ (CONCURRENTLY)`);
    }
  }
  if (phase === 'data' && /\b(CREATE|ALTER|DROP)\s+(TABLE|INDEX|COLUMN)\b/i.test(text)) {
    problems.push('DDL у data-міграції: структура — у schema/, індекси — у index/');
  }
  if (phase === 'index') {
    const statements = text
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const statement of statements) {
      const ok =
        /^CREATE\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY\s+IF\s+NOT\s+EXISTS\b/i.test(statement) ||
        /^DROP\s+INDEX\s+CONCURRENTLY\s+IF\s+EXISTS\b/i.test(statement);
      if (!ok) problems.push(`лише CREATE INDEX CONCURRENTLY IF NOT EXISTS: «${statement}»`);
    }
  }
  return problems;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);

if (isMain) {
  const dir = resolve(import.meta.dirname, '..', 'migrations');
  const violations = [];
  // D8: раннер читає лише каталоги фаз, тож SQL-файл поруч із ними ніколи не виконається.
  for (const name of readdirSync(dir).filter((entry) => entry.endsWith('.sql'))) {
    violations.push(
      `migrations/${name}: поза фазою — раннер його не виконає (schema/, data/, index/)`,
    );
  }
  for (const phase of ['schema', 'data', 'index']) {
    const phaseDir = join(dir, phase);
    if (!existsSync(phaseDir)) continue;
    for (const file of readdirSync(phaseDir).filter((name) => name.endsWith('.sql'))) {
      for (const problem of checkMigration(phase, readFileSync(join(phaseDir, file), 'utf8'))) {
        violations.push(`migrations/${phase}/${file}: ${problem}`);
      }
    }
  }
  if (violations.length > 0) {
    console.error('Міграції порушують правила:\n' + violations.map((v) => `  - ${v}`).join('\n'));
    process.exit(1);
  }
  console.log('Міграції відповідають правилам (expand-only, CONCURRENTLY).');
}
