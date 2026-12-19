# taskflow

Taskflow — трекер задач для студентів і невеликих команд: проєкти з учасниками, задачі з
етапами, пріоритетами 1–3, дедлайнами, тегами, виконавцем і прогресом. Користувачі входять за
email і паролем (JWT).

Стек: Node.js 20+, Fastify, PostgreSQL (`pg`, чистий SQL). Курс: РПЗнП Node.JS.

> Роботу виконано з AI-асистентами: перша спроба — Claude, повторна робота після аудиту —
> DeepSeek Harness. Справжній слід рішень і відгуків — у `ai/`; коміти мають трейлер
> `Co-Authored-By`.

## Локальний запуск

```bash
npm ci
npm run check
npm start                  # DATA_SOURCE=memory за замовчуванням
```

З PostgreSQL (окремий порт 55432):

```bash
docker compose up -d --wait db
export DATABASE_URL=postgres://taskflow:taskflow@localhost:55432/taskflow
npm run migrate            # schema → data → index; можна окремо: schema, data, index
SEED_PASSWORD=… npm run seed   # необов'язково, окремо від міграцій
DATA_SOURCE=pg npm run check:flow
DATA_SOURCE=pg npm start
```

У `NODE_ENV=production` потрібен `JWT_SECRET`. `GIT_SHA=<sha> npm start` задає значення для
`GET /version`.

## Тести

```bash
npm test                   # Docker PostgreSQL + міграції + build + unit/integration/e2e
TEST_DATABASE_URL=… npm test   # те саме на наявній БД, без Docker
npm run coverage           # гілкове покриття tasks.js, password.js, db/index.js
npm run mutation           # Stryker; звіт docs/task3/mutation-report.md
```

## Docker

Production-образ збирається з `Dockerfile` (без dev-залежностей, від `node`). Entrypoint запускає
`schema`-міграції до старту, `data` та `index` — у фоні під advisory lock, потім сервер.
`GET /health` перевіряє БД (503, якщо вона недоступна). `compose.yaml` — локальні app і db;
`docker-compose.test.yml` — ізольована тимчасова БД для `npm test`.

## CI/CD

- **CI** (`.github/workflows/ci.yml`): PR і push у `main`; джоби `commits`, `check`, `test`,
  `docker`. `commits` перевіряє Conventional Commits, `check` запускає `npm run check`,
  `test` — `npm test` з PostgreSQL, `docker` — збірку образу.
- **Захист `main`**: зміни лише через PR; required checks — `commits`, `check`, `test`, `docker`;
  direct push заборонено навіть адміністратору.
- **CD**: після push у `main` Render сам збирає Dockerfile й деплоить `taskflow-staging`.
  `.github/workflows/cd.yml` чекає, доки публічний `GET /health` стане 200, а `GET /version`
  поверне SHA коміту. Секретів БД і SSH у Actions немає.

### Перше налаштування Render

1. Render → New → Blueprint → repo `nightweree/taskflow-rpznp` (гілка `main`).
2. Render створює web service `taskflow-staging` і PostgreSQL `taskflow-staging-db` із
   `render.yaml`.
3. У GitHub → Settings → Secrets and variables → Actions створити **Variable** `STAGING_URL`
   з публічною адресою сервісу (без слеша в кінці). Інших секретів не потрібно.

Публічний staging: <https://taskflow-staging-wtss.onrender.com>. Реальні прогони CI, CD,
захист `main` і навмисно червоний PR — у `docs/task4/evidence.md`.

## Перформанс і бібліотека

```bash
docker compose up -d --wait db
export DATABASE_URL=postgres://taskflow:taskflow@localhost:55432/taskflow
npm run migrate
npm run perf:seed                         # 50 000 задач, 20 проєктів, 200 тегів
npm run load -- --label local-p95-1       # p50/p95/p99, CPU, RSS, розмір відповіді
npm run profile -- --label local-profile  # те саме + --cpu-prof
node scripts/perf/top.mjs <файл.cpuprofile> 15
```

`GET /tasks` пагінується (`limit` 1–200, default 50; `offset`, default 0) і сортується за
`(created_at, id)`; теги агрегуються лише для сторінки. Індекс `tasks_created_idx` створюється
у фазі `migrations/index` через `CONCURRENTLY`. Ретраї та класифікація помилок БД винесені в
`packages/db-resilient` (DI: `pool`, `logger`, `createUnavailableError`; контракт
`index.d.ts`). Локальні повтори й плани: `docs/task5/results/local-summary.md`.

## Структура

| Шлях | Призначення |
| --- | --- |
| `src/routes`, `src/services`, `src/repositories`, `src/db` | HTTP → бізнес-логіка → SQL → PostgreSQL |
| `src/context`, `src/logger`, `src/errors` | AsyncLocalStorage-контекст, JSON-логи з `processId`, помилки |
| `migrations/schema`, `migrations/data`, `migrations/index` | фази міграцій: блокуюча, дані, індекси CONCURRENTLY |
| `standards/`, `adr/` | власні стандарти й MADR-рішення |
| `docs/taskN/`, `ai/` | захист, специфікації та справжній слід роботи з AI |
| `.github/workflows/`, `render.yaml` | CI, перевірка CD і Render Blueprint |
| `packages/db-resilient/` | окрема бібліотека ретраїв із DI та типовим контрактом |
| `scripts/perf/` | seed, autocannon-вимірювання, CPU-профіль, топ функцій |

## Завдання

- Завдання 1: `docs/task1/spec.md`, `docs/task1/DEFENSE.md`
- Завдання 2: `docs/task2/spec.md`, `docs/task2/DEFENSE.md`
- Завдання 3: `docs/task3/spec.md`, `docs/task3/DEFENSE.md`, `docs/task3/mutation-report.md`
- Завдання 4: `docs/task4/spec.md`, `docs/task4/DEFENSE.md`
- Завдання 5: `docs/task5/spec.md`, `docs/task5/DEFENSE.md`, `docs/task5/results/local-summary.md`
