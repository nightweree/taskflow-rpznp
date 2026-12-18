# taskflow

Трекер задач: користувачі входять за email і паролем (JWT), ведуть проєкти й задачі зі
статусами, пріоритетами, дедлайнами та тегами.

Стек: Node.js 20+, Fastify, PostgreSQL (`pg`, чистий SQL). Курс: РПЗнП Node.JS.

> Роботу виконано з AI-асистентом (Claude). Слід: `ai/`, трейлери `Co-Authored-By` у комітах.

## Запуск

```bash
npm install          # ставить залежності й вмикає git-hooks (prepare)
npm run check        # формат, лінт, межі шарів, збірка, smoke-тест, наскрізний прогін API
npm start            # сервер на :3000 (DATA_SOURCE=memory за замовчуванням, статичні дані)
```

З PostgreSQL:

```bash
export DATABASE_URL=postgres://taskflow:taskflow@localhost:5432/taskflow
npm run migrate                      # усі фази: schema, data, index (migrations/README.md)
SEED_PASSWORD=… npm run seed         # демо-користувач, окремо від міграцій
DATA_SOURCE=pg npm run check:flow    # той самий прогін на реальній БД
DATA_SOURCE=pg npm start
```

Тести:

```bash
npm test                 # піднімає PostgreSQL (docker compose), міграції, unit + integration + e2e
TEST_DATABASE_URL=postgres://… npm test   # те саме на вже наявній БД, без Docker
npm run coverage         # покриття гілок критичних модулів
npm run mutation         # Stryker, звіт у docs/task3/mutation-report.md
```

Навантаження (завдання 5; потрібна PostgreSQL, `DATABASE_URL` на окрему БД — `perf:seed` її очищає):

```bash
npm run migrate && npm run perf:seed     # 50 000 задач
npm run load -- --label my-run           # autocannon, результат у docs/task5/results/my-run.json
npm run profile -- --label my-profile    # те саме з node --cpu-prof (reports/cpu-profile/)
node scripts/perf/top.mjs reports/cpu-profile/my-profile/<файл>.cpuprofile   # топ функцій
```

`GET /tasks` пагінується: `?limit=50&offset=0` (limit 1–200).

Демо-користувач для режиму `memory`: `demo@taskflow.dev` / `demo-pass-1`.
У `NODE_ENV=production` потрібен `JWT_SECRET`.

`GIT_SHA=$(git rev-parse HEAD) npm start` — тоді `/version` повертає SHA коміту.

## CI/CD і staging (завдання 4)

- CI (`.github/workflows/ci.yml`): на кожен PR і push у `main` — `commits`, `check`, `test`, `docker`.
- CD (`.github/workflows/cd.yml`): після зеленого CI на `main` образ `ghcr.io/<repo>:<sha>` →
  deploy hook Render → чекає, доки `GET /version` на staging поверне цей SHA.
- CI-джоба `docker` запускає зібраний образ із PostgreSQL і перевіряє `/health` та `/version`.
- Контейнер: `schema`-міграції до старту, `data` і `index` у фоні; `/health` = 200 лише з БД.

Одноразове налаштування (робить власник репозиторію):

1. Render → New → Blueprint → цей репозиторій (`render.yaml`). Перед цим: Render → Settings →
   Container Registry Credentials → `ghcr` (GitHub PAT з `read:packages`).
2. GitHub → Settings → Secrets → Actions: `RENDER_DEPLOY_HOOK` (Render → сервіс → Settings →
   Deploy Hook). Variables: `STAGING_URL` (наприклад `https://taskflow-staging.onrender.com`).
3. GitHub → Settings → Branches → правило для `main`: require PR, require status checks
   `commits`, `check`, `test`, `docker`.

## Структура

| Шлях                                      | Призначення                                                       |
| ----------------------------------------- | ----------------------------------------------------------------- |
| `src/routes`                              | HTTP-шар                                                          |
| `src/services`                            | бізнес-операції                                                   |
| `src/repositories`                        | SQL                                                               |
| `src/db`                                  | адаптер: збирає пул, логер і помилки для `@taskflow/db-resilient` |
| `packages/db-resilient`                   | бібліотека ретраїв БД (свій `package.json`, `index.d.ts`)         |
| `src/config`                              | змінні середовища                                                 |
| `src/context`, `src/logger`, `src/errors` | контекст запиту (AsyncLocalStorage), JSON-логер, помилки домену   |
| `migrations/`                             | SQL-міграції фазами `schema/`, `data/`, `index/`                  |
| `standards/`                              | власні стандарти: spec, ADR, Definition of Done, перевірки        |
| `adr/`                                    | рішення                                                           |
| `docs/taskN/`                             | `spec.md` і `DEFENSE.md` кожного завдання                         |
| `ai/`                                     | слід роботи з AI                                                  |

## Завдання

- Завдання 1: `docs/task1/spec.md`, `docs/task1/DEFENSE.md`
- Завдання 2: `docs/task2/spec.md`, `docs/task2/DEFENSE.md`
- Завдання 3: `docs/task3/spec.md`, `docs/task3/DEFENSE.md`, `docs/task3/mutation-report.md`
- Завдання 4: `docs/task4/spec.md`, `docs/task4/DEFENSE.md`
- Завдання 5: `docs/task5/spec.md`, `docs/task5/DEFENSE.md`, `docs/task5/results/`, ADR 0009, 0010
