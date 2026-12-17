# taskflow

Трекер задач: користувачі входять за email і паролем (JWT), ведуть проєкти й задачі зі
статусами, пріоритетами, дедлайнами та тегами.

Стек: Node.js 20+, Fastify, PostgreSQL (`pg`, чистий SQL). Курс: РПЗнП Node.JS.

> Роботу виконано з AI-асистентом (Claude). Слід: `ai/`, трейлери `Co-Authored-By` у комітах.

## Запуск

```bash
npm install          # ставить залежності й вмикає git-hooks (prepare)
npm run check        # формат, лінт, межі шарів, збірка, smoke-тест
npm start            # сервер на :3000, GET /health, GET /version
```

`GIT_SHA=$(git rev-parse HEAD) npm start` — тоді `/version` повертає SHA коміту.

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

## Завдання

- Завдання 1: `docs/task1/spec.md`, `docs/task1/DEFENSE.md`
