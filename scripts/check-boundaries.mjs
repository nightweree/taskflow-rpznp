// Перевіряє межі шарів із docs/task1/spec.md. Без залежностей, лише Node.js.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const srcDir = join(root, 'src');

const rules = {
  routes: { layers: ['repositories', 'db'], packages: ['pg'] },
  services: { layers: ['routes', 'db'], packages: ['fastify', 'pg'] },
  repositories: { layers: ['routes', 'services'], packages: ['fastify', 'pg'] },
  db: { layers: ['routes', 'services', 'repositories'], packages: ['fastify'] },
};

const importRe = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(js|mjs)$/.test(name) ? [full] : [];
  });
}

const violations = [];

for (const file of walk(srcDir)) {
  const layer = relative(srcDir, file).split(/[\\/]/)[0];
  const rule = rules[layer];
  if (!rule) continue;
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(importRe)) {
    const spec = match[1];
    if (spec.startsWith('.')) {
      const target = relative(srcDir, resolve(dirname(file), spec)).split(/[\\/]/)[0];
      if (rule.layers.includes(target)) {
        violations.push(
          `${relative(root, file)}: ${layer} не може імпортувати ${target} (${spec})`,
        );
      }
    } else if (rule.packages.includes(spec)) {
      violations.push(`${relative(root, file)}: ${layer} не може імпортувати пакет ${spec}`);
    }
  }
}

if (violations.length > 0) {
  console.error('Порушено межі шарів:\n' + violations.map((v) => `  - ${v}`).join('\n'));
  process.exit(1);
}
console.log('Межі шарів дотримано.');
