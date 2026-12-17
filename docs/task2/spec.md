# spec — Завдання 2: робочий застосунок (прототип → БД)

**Намір.** Реалізувати сценарії taskflow через HTTP API спочатку на статичних (in-memory)
даних, потім замінити джерело на PostgreSQL, не змінюючи routes і services. Рішення студента:
`ai/02-task2-intent.md`. Межі шарів: `docs/task1/spec.md`.

## Сценарії й API (усі, крім register/login, потребують `Authorization: Bearer <JWT>`)

| Сценарій                | Запит                                  | Успіх | Помилки                                          |
| ----------------------- | -------------------------------------- | ----- | ------------------------------------------------ |
| Реєстрація              | `POST /auth/register {email,password}` | 201   | 400 схема; 409 email зайнятий                    |
| Логін                   | `POST /auth/login {email,password}`    | 200 `{token}` | 401 невірні дані                         |
| Створити проєкт         | `POST /projects {name}`                | 201   | 400                                              |
| Список проєктів         | `GET /projects`                        | 200   | —                                                |
| Видалити проєкт         | `DELETE /projects/:id`                 | 204   | 404 (чужий або немає)                            |
| Створити тег / список   | `POST /tags {name}`, `GET /tags`       | 201 / 200 | 409 дубль імені                              |
| Створити задачу         | `POST /tasks {projectId,title,priority?,dueAt?,tagIds?}` | 201 | 400; 404 проєкт/тег чужий; 409 ключ ідемпотентності з іншим тілом |
| Змінити статус          | `PATCH /tasks/:id/status {status}`     | 200   | 404; 409 недопустимий перехід                    |
| Фільтр задач            | `GET /tasks?projectId&status&tagId`    | 200   | 400                                              |

Єдиний формат помилки: `{"error":{"code","message","processId"}}`. Статуси переходять лише на
сусідні: `todo ↔ in_progress ↔ done`. `priority`: `low|medium|high` (за замовчуванням `medium`).

## Схема БД (`migrations/0001_init.sql`)

`users(id uuid, email unique lower, password_hash, created_at)`, `projects(id, owner_id→users, name)`,
`tags(id, owner_id→users, name, unique(owner_id,name))`, `tasks(id, project_id→projects ON DELETE
CASCADE, assignee_id null, title, status, priority, due_at, created_at, updated_at)`,
`task_tags(task_id, tag_id, PK обох; CASCADE)`, `idempotency_keys(user_id, key, request_hash,
response_status, response_body, PK(user_id,key))`. Індекс `tasks(project_id, status)`.

## Запити (лише в `src/repositories`)

Створення задачі + `task_tags` — одна транзакція; фільтр списку — один `SELECT` із `JOIN task_tags`
за потреби; видалення проєкту — один `DELETE` (каскад).

## Критерії прийняття

- B1. Усі сценарії таблиці працюють і з `DATA_SOURCE=memory`, і з `DATA_SOURCE=pg` без змін у
  `routes` і `services`; `npm run check` і `npm run check:flow` (наскрізний прогін API) проходять.
- B2. Кожен рядок логу — JSON з `processId`; той самий `processId` у всіх логах одного запиту, у
  заголовку `x-process-id` відповіді та в полі помилки. Лог-функції не приймають `processId`
  параметром — його бере `AsyncLocalStorage`.
- B3. Один глобальний обробник помилок; у коді немає `try/catch` у routes і services, окрім
  перетворення помилок із контрольованим текстом.
- B4. Повторний `POST /tasks` з тим самим `Idempotency-Key` і тілом не створює дубля й
  повертає збережену відповідь першого виклику (знімок на момент створення, навіть якщо задачу
  вже змінено); з іншим тілом — 409.
- B5. Transient-помилки БД (`40001`, `40P01`, обрив з'єднання) повторюються до 3 разів із
  паузою; після вичерпання — 503 `DATA_SOURCE_UNAVAILABLE`, а не 500.
- B6. Паролі зберігаються лише як `scrypt`-хеш; `password_hash` не потрапляє у відповідь і лог.
- B7. Немає N+1: список задач з тегами виконує сталу кількість запитів.
- B8. Критерії A1–A7 із завдання 1 лишаються чинними.
- B9. У `NODE_ENV=production` сервер не стартує без `JWT_SECRET` (дефолтний секрет лише для
  локальної розробки). Чужі проєкти, теги й задачі недоступні (404), що перевіряє `check:flow`.

## Поза обсягом

Рефреш-токени, ролі, пагінація, мутаційні й E2E-тести (завдання 3), CI/CD (завдання 4).
