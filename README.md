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
npm run check        # формат, лінт, межі шарів, збірка, smoke-тест
npm start            # сервер на :3000, GET /health, GET /version
```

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
Якщо порт 3000 зайнятий, задай інший: `$env:TASKFLOW_PORT=3100` (або
`TASKFLOW_PORT=3100 docker compose up ...` у POSIX-оболонці).

## Структура

| Шлях               | Призначення                                              |
| ------------------ | -------------------------------------------------------- |
| `src/routes`       | HTTP-шар                                                 |
| `src/services`     | бізнес-операції                                          |
| `src/repositories` | SQL                                                      |
| `src/db`           | пул з'єднань                                             |
| `src/config`       | змінні середовища                                        |
| `standards/`       | власні стандарти: spec, ADR, Definition of Done, перевірки |
| `adr/`             | рішення                                                  |
| `docs/taskN/`      | `spec.md` і `DEFENSE.md` кожного завдання                |
| `ai/`              | слід роботи з AI                                         |
| `Dockerfile`       | образ застосунку на Node.js                               |
| `compose.yaml`     | запуск і перевірка в контейнері                          |

## Завдання

- Завдання 1: `docs/task1/spec.md`, `docs/task1/DEFENSE.md`

## Повторна робота

Історія першої спроби збережена. 19.12.2026 студент провів повторне рев’ю: власний намір і
рішення — `ai/00-intent.md`, відгук на три знайдені розходження — `ai/02-recovery-feedback.md`.
