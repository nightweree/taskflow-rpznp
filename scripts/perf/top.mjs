// Агрегує .cpuprofile: топ функцій за self-time. Використання: node scripts/perf/top.mjs <файл> [N]
import { readFileSync } from 'node:fs';

const [file, n = '12'] = process.argv.slice(2);
const profile = JSON.parse(readFileSync(file, 'utf8'));
const self = new Map();
const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const dt = profile.timeDeltas;
profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (dt[i] ?? 0)));
const total = [...self.values()].reduce((a, b) => a + b, 0);
const agg = new Map();
for (const [id, t] of self) {
  const { functionName, url, lineNumber } = byId.get(id).callFrame;
  const key = `${functionName || '(anon)'}  ${url.replace(/.*taskflow\//, '')}:${lineNumber + 1}`;
  agg.set(key, (agg.get(key) ?? 0) + t);
}
[...agg.entries()]
  .sort((a, b) => b[1] - a[1])
  .slice(0, Number(n))
  .forEach(([key, t]) => console.log(`${((t / total) * 100).toFixed(1).padStart(5)}%  ${key}`));
