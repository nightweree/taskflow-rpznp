# taskflow

Taskflow — трекер задач для студентів і невеликих команд: проєкти з учасниками, задачі з
етапами, пріоритетами 1–3, дедлайнами, тегами, виконавцем і прогресом. Користувачі входять за
email і паролем (JWT).

Стек: Node.js 20+, Fastify, PostgreSQL (`pg`, чистий SQL). Курс: РПЗнП Node.JS.

> Роботу виконано з AI-асистентами: перша спроба — Claude, повторна робота після аудиту —
> DeepSeek Harness. Справжній слід рішень і відгуків — у `ai/`; коміти мають трейлер
> `Co-Authored-By`.

## Запуск

### Локально

```bash
npm ci               # ставить залежності й вмикає git-hooks (prepare)
npm run check        # формат, лінт, межі, тести меж, збірка, smoke і наскрізний прогін API
npm start            # сервер на :3000 (DATA_SOURCE=memory за замовчуванням)
```

З PostgreSQL:

```bash
export DATABASE_URL=postgres://taskflow:taskflow@localhost:5432/taskflow
npm run migrate                      # застосувати migrations/*.sql
DATA_SOURCE=pg npm run check:flow    # той самий прогін на реальній БД
DATA_SOURCE=pg npm start
```

Демо-користувач для режиму `memory`: `demo@taskflow.dev` / `demo-pass-1`.
У `NODE_ENV=production` потрібен `JWT_SECRET`.

`GIT_SHA=$(git rev-parse HEAD) npm start` — тоді `/version` повертає SHA коміту.

### Docker

```bash
docker compose build
docker compose run --rm app npm run check
GIT_SHA=$(git rev-parse HEAD) docker compose up -d --build --wait
curl http://localhost:3000/health
curl http://localhost:3000/version
docker compose down
```

У PowerShell SHA передається так: `$env:GIT_SHA=(git rev-parse HEAD); docker compose up -d --build --wait`.
Якщо порт 3000 зайнятий, задай інший: `$env:TASKFLOW_PORT=3100`.

## Структура

| Шлях               | Призначення                                              |
| ------------------ | -------------------------------------------------------- |
| `src/routes`       | HTTP-шар                                                 |
| `src/services`     | бізнес-операції                                          |
| `src/repositories` | SQL                                                      |
| `src/db`           | пул з'єднань                                             |
| `src/config`       | змінні середовища                                        |
| `src/context`, `src/logger`, `src/errors` | контекст запиту, JSON-логер, помилки домену |
| `migrations/`      | SQL-міграції (`npm run migrate`)                         |
| `standards/`       | власні стандарти: spec, ADR, Definition of Done, перевірки |
| `adr/`             | рішення                                                  |
| `docs/taskN/`      | `spec.md` і `DEFENSE.md` кожного завдання                |
| `ai/`              | слід роботи з AI                                         |
| `Dockerfile`       | образ застосунку на Node.js                               |
| `compose.yaml`     | запуск і перевірка в контейнері                          |

## Завдання

- Завдання 1: `docs/task1/spec.md`, `docs/task1/DEFENSE.md`
- Завдання 2: `docs/task2/spec.md`, `docs/task2/DEFENSE.md`

## Повторна робота

Історія першої спроби збережена. 19.12.2026 студент провів повторне рев’ю Завдання 1: власний
намір і рішення — `ai/00-intent.md`, відгук на три знайдені розходження —
`ai/02-recovery-feedback.md`.
