// Навантажувальний тест на реально запущеному сервері (окремий процес, DATA_SOURCE=pg).
// Використання: node scripts/perf/load.mjs [--label назва] [--profile]
import autocannon from 'autocannon';
import { execFileSync, execSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { config } from '../../src/config/index.js';

// autocannon за замовчуванням віддає p90, p97.5, p99. Додаємо p95 до того самого HDR-гістограма.
createRequire(import.meta.url)('hdr-histogram-percentiles-obj').percentiles.push(95);

const root = resolve(import.meta.dirname, '..', '..');
const args = process.argv.slice(2);
const label = args.includes('--label') ? args[args.indexOf('--label') + 1] : 'run';
const profile = args.includes('--profile');
const DURATION = Number(process.env.PERF_DURATION ?? 10);
const CONNECTIONS = Number(process.env.PERF_CONNECTIONS ?? 32);

const sha = execSync('git rev-parse HEAD', { cwd: root }).toString().trim();
const port = await new Promise((resolvePort) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = probe.address();
    probe.close(() => resolvePort(free));
  });
});
const base = `http://127.0.0.1:${port}`;
const profDir = resolve(root, 'reports', 'cpu-profile', label);
mkdirSync(profDir, { recursive: true });

const server = spawn(
  process.execPath,
  [...(profile ? ['--cpu-prof', `--cpu-prof-dir=${profDir}`] : []), 'src/server.js'],
  {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_SOURCE: 'pg',
      DATABASE_URL: config.databaseUrl,
      JWT_SECRET: 'perf-secret',
      GIT_SHA: sha,
    },
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
  },
);
let started = false;
server.stdout.on('data', (chunk) => {
  if (String(chunk).includes('server_started')) started = true;
});
for (let i = 0; i < 100 && !started; i += 1) await new Promise((r) => setTimeout(r, 100));
if (!started) throw new Error('Сервер не стартував');

const usage = () => {
  if (process.platform === 'win32') {
    const script = `$p=Get-Process -Id ${server.pid} -ErrorAction Stop; Write-Output "$($p.TotalProcessorTime.Ticks) $($p.WorkingSet64)"`;
    const [ticks, bytes] = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8' },
    )
      .trim()
      .split(/\s+/)
      .map(Number);
    return { cpuSeconds: ticks / 10_000_000, rssMb: Math.round(bytes / 1024 / 1024) };
  }
  const fields = readFileSync(`/proc/${server.pid}/stat`, 'utf8').split(' ');
  const status = readFileSync(`/proc/${server.pid}/status`, 'utf8');
  return {
    cpuSeconds: (Number(fields[13]) + Number(fields[14])) / 100,
    rssMb: Math.round(Number(status.match(/VmRSS:\s+(\d+) kB/)[1]) / 1024),
  };
};

async function json(method, path, body, token) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.json();
}

const results = {
  label,
  sha,
  when: new Date().toISOString(),
  duration: DURATION,
  connections: CONNECTIONS,
  scenarios: {},
};

try {
  const { token } = await json('POST', '/auth/login', {
    email: 'perf@taskflow.dev',
    password: 'demo-pass-1',
  });
  const projects = await json('GET', '/projects', undefined, token);
  const tags = await json('GET', '/tags', undefined, token);
  const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const projectId = projects[0].id;
  const tagIds = tags.slice(0, 2).map((tag) => tag.id);

  const scenarios = [
    ['S1a_list_all', { method: 'GET', path: '/tasks', headers: auth }],
    [
      'S1b_list_filtered',
      { method: 'GET', path: `/tasks?projectId=${projectId}&status=todo`, headers: auth },
    ],
    ['S1c_list_projects', { method: 'GET', path: '/projects', headers: auth }],
    [
      'S2_create_task',
      {
        method: 'POST',
        path: '/tasks',
        headers: auth,
        body: JSON.stringify({ projectId, title: 'Навантаження', tagIds }),
      },
    ],
    [
      'S3_login',
      {
        method: 'POST',
        path: '/auth/login',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'perf@taskflow.dev', password: 'demo-pass-1' }),
      },
    ],
  ];

  for (const [name, request] of scenarios) {
    const before = usage();
    const run = await autocannon({
      url: base,
      connections: CONNECTIONS,
      duration: DURATION,
      requests: [request],
    });
    const after = usage();
    const cpuSeconds = after.cpuSeconds - before.cpuSeconds;
    results.scenarios[name] = {
      reqPerSec: Math.round(run.requests.average),
      latencyMs: {
        p50: run.latency.p50,
        p90: run.latency.p90,
        p95: run.latency.p95,
        p97_5: run.latency.p97_5,
        p99: run.latency.p99,
        max: run.latency.max,
      },
      errors: run.errors + run.timeouts,
      non2xx: run.non2xx,
      mbPerSec: Number((run.throughput.average / 1024 / 1024).toFixed(1)),
      avgResponseKb: Number((run.throughput.total / Math.max(run['2xx'], 1) / 1024).toFixed(1)),
      cpuPercentOfOneCore: Math.round((cpuSeconds / DURATION) * 100),
      rssMbBefore: before.rssMb,
      rssMbAfter: after.rssMb,
    };
    const s = results.scenarios[name];
    console.log(
      `${name.padEnd(20)} ${String(s.reqPerSec).padStart(6)} req/s  p50 ${s.latencyMs.p50}  p95 ${s.latencyMs.p95}  p97.5 ${s.latencyMs.p97_5}  p99 ${s.latencyMs.p99} мс  CPU ${s.cpuPercentOfOneCore}%  RSS ${s.rssMbAfter} МБ  resp ${s.avgResponseKb} КБ  err ${s.errors}/${s.non2xx}`,
    );
  }
  const version = await json('GET', '/version');
  results.versionEndpoint = version.sha;
} finally {
  if (server.connected) server.send('shutdown');
  else server.kill('SIGINT');
  await new Promise((done) => {
    const timer = setTimeout(() => {
      server.kill('SIGKILL');
      done();
    }, 5000);
    server.once('exit', () => {
      clearTimeout(timer);
      done();
    });
  });
}

mkdirSync(resolve(root, 'docs/task5/results'), { recursive: true });
const out = resolve(root, `docs/task5/results/${label}.json`);
writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
console.log(`\nРезультат: ${out}\nSHA: ${sha}`);
