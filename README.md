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
npm run migrate                      # застосувати migrations/*.sql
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

Демо-користувач для режиму `memory`: `demo@taskflow.dev` / `demo-pass-1`.
У `NODE_ENV=production` потрібен `JWT_SECRET`.

`GIT_SHA=$(git rev-parse HEAD) npm start` — тоді `/version` повертає SHA коміту.

## Структура

| Шлях               | Призначення                                              |
| ------------------ | -------------------------------------------------------- |
| `src/routes`       | HTTP-шар                                                 |
| `src/services`     | бізнес-операції                                          |
| `src/repositories` | SQL                                                      |
| `src/db`           | пул з'єднань                                             |
| `src/config`       | змінні середовища                                        |
| `src/context`, `src/logger`, `src/errors` | контекст запиту (AsyncLocalStorage), JSON-логер, помилки домену |
| `migrations/`      | SQL-міграції (`npm run migrate`)                         |
| `standards/`       | власні стандарти: spec, ADR, Definition of Done, перевірки |
| `adr/`             | рішення                                                  |
| `docs/taskN/`      | `spec.md` і `DEFENSE.md` кожного завдання                |
| `ai/`              | слід роботи з AI                                         |

## Завдання

- Завдання 1: `docs/task1/spec.md`, `docs/task1/DEFENSE.md`
- Завдання 2: `docs/task2/spec.md`, `docs/task2/DEFENSE.md`
- Завдання 3: `docs/task3/spec.md`, `docs/task3/DEFENSE.md`, `docs/task3/mutation-report.md`
