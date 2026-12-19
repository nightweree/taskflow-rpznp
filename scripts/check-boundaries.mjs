// Перевіряє межі шарів із docs/task1/spec.md. Без залежностей, лише Node.js.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const root = process.argv[2] ? resolve(process.argv[2]) : resolve(import.meta.dirname, '..');
const srcDir = join(root, 'src');

const rules = {
  routes: { layers: ['repositories', 'db'], packages: ['pg'] },
  services: { layers: ['routes', 'db'], packages: ['fastify', 'pg'] },
  repositories: { layers: ['routes', 'services'], packages: ['fastify', 'pg'] },
  db: { layers: ['routes', 'services', 'repositories'], packages: ['fastify'] },
};

const dependencyPatterns = [
  // Статичний import, import ... from і export ... from.
  /\b(?:import|export)\s+(?:[^'"();]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  // Динамічний import() з рядковим літералом.
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  // require() не використовується в ESM, але теж є залежністю.
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

// D4: статичний import/export для перевірки обходу публічного контракту пакета.
const importRe = /\b(?:import|export)\s+(?:[^'"();]*?\s+from\s+)?['"]([^'"]+)['"]/g;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(js|mjs)$/.test(name) ? [full] : [];
  });
}

function packageName(specifier) {
  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/');
    return name ? `${scope}/${name}` : scope;
  }
  return specifier.split('/')[0];
}

function dependencies(text) {
  const specifiers = new Set();
  for (const pattern of dependencyPatterns) {
    for (const match of text.matchAll(pattern)) specifiers.add(match[1]);
  }
  return specifiers;
}

const violations = [];

for (const file of walk(srcDir)) {
  const layer = relative(srcDir, file).split(/[\\/]/)[0];
  const rule = rules[layer];
  if (!rule) continue;
  const text = readFileSync(file, 'utf8');
  for (const specifier of dependencies(text)) {
    if (specifier.startsWith('.')) {
      const target = relative(srcDir, resolve(dirname(file), specifier)).split(sep)[0];
      if (rule.layers.includes(target)) {
        violations.push(
          `${relative(root, file)}: ${layer} не може імпортувати ${target} (${specifier})`,
        );
      }
    } else if (rule.packages.includes(packageName(specifier))) {
      violations.push(`${relative(root, file)}: ${layer} не може імпортувати пакет ${specifier}`);
    }
  }
}

// D4: основний код імпортує бібліотеки лише за іменем пакета (публічний контракт),
// а бібліотеки не знають про застосунок і не мають залежностей на нього.
const packagesDir = join(root, 'packages');
for (const file of walk(srcDir)) {
  for (const match of readFileSync(file, 'utf8').matchAll(importRe)) {
    const spec = match[1];
    const resolved = spec.startsWith('.') ? resolve(dirname(file), spec) : '';
    if (resolved.startsWith(packagesDir) || /^@taskflow\/[^/]+\//.test(spec)) {
      violations.push(
        `${relative(root, file)}: імпорт бібліотеки в обхід публічного контракту (${spec})`,
      );
    }
  }
}
try {
  for (const file of walk(packagesDir).filter((f) => !f.includes('node_modules'))) {
    for (const match of readFileSync(file, 'utf8').matchAll(importRe)) {
      const spec = match[1];
      const resolved = spec.startsWith('.') ? resolve(dirname(file), spec) : '';
      const own = join(packagesDir, relative(packagesDir, file).split(/[\\/]/)[0]);
      if (spec === 'pg' || spec === 'fastify' || (resolved && !resolved.startsWith(own))) {
        violations.push(
          `${relative(root, file)}: бібліотека залежить від зовнішнього коду (${spec})`,
        );
      }
    }
  }
} catch {
  // теки packages немає
}

if (violations.length > 0) {
  console.error('Порушено межі шарів:\n' + violations.map((v) => `  - ${v}`).join('\n'));
  process.exit(1);
}
console.log('Межі шарів дотримано.');
