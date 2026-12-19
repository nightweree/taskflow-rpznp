# spec — Завдання 2: робочий застосунок (прототип → PostgreSQL)

**Намір.** Реалізувати основні сценарії taskflow з Завдання 1 через HTTP API спочатку на
статичних даних, потім на PostgreSQL, не змінюючи routes і services. Вхід студента —
`ai/04-task2-recovery.md`. Межі шарів — `docs/task1/spec.md`.

## Рішення

- Контекст запиту — `AsyncLocalStorage`: один хук створює `processId` і місце для `userId`,
  логер бере їх без параметрів (ADR 0006).
- Міграції — власний SQL-ранер із журналом `schema_migrations` (ADR 0008).
- Ретраї — читання на будь-яких transient-помилках; записи й транзакції лише на безпечних
  `40001`, `40P01`, `ECONNREFUSED`. Створення задачі підтримує `Idempotency-Key` (ADR 0007).
- PostgreSQL, `pg`, чистий SQL лише в репозиторіях; `pg` імпортується лише в `src/db`.

## HTTP API

Усі маршрути, крім register/login, потребують `Authorization: Bearer <JWT>`. Помилка має
форму `{"error":{"code","message","processId"}}`.

| Сценарій | Запит | Успіх | Помилки |
| --- | --- | --- | --- |
| Реєстрація | `POST /auth/register {email,password}` | 201 `{id,email}` | 400 схема; 409 `EMAIL_TAKEN` |
| Логін | `POST /auth/login {email,password}` | 200 `{token}` | 401 |
| Створити проєкт | `POST /projects {name}` | 201 | 400; власник одразу стає учасником |
| Список проєктів | `GET /projects` | 200 | лише доступні користувачу |
| Додати учасника | `POST /projects/:id/members {email}` | 201 `{id,email,joinedAt}` | 404; 409 `ALREADY_MEMBER`; лише власник |
| Учасники | `GET /projects/:id/members` | 200 | 404; лише учасник проєкту |
| Видалити проєкт | `DELETE /projects/:id` | 204 | 404; лише власник; каскад |
| Теги | `POST /tags {name}`, `GET /tags` | 201 / 200 | 409 `TAG_EXISTS`; власні теги користувача |
| Створити задачу | `POST /tasks {projectId,title,assigneeId?,priority?,dueAt?,tagIds?}` | 201 | 400; 404; 409 `IDEMPOTENCY_KEY_REUSED` |
| Змінити статус | `PATCH /tasks/:id/status {status}` | 200 | 404; 409 `INVALID_STATUS_TRANSITION` |
| Список задач | `GET /tasks?projectId&status&tagId` | 200 | 400; лише задачі доступних проєктів |
| Прогрес | `GET /projects/:id/progress` | 200 `{done,total,percent,cancelled}` | 404; лише учасник |

`priority`: ціле 1 (найвищий), 2 (середній, default), 3 (низький). `assigneeId` — лише учасник
проєкту, інакше 400. `status`: `todo → in_progress | cancelled`; `in_progress → review | cancelled`;
`review → done | in_progress | cancelled`; `done` і `cancelled` кінцеві. Задачу створює будь-який
учасник; теги мають належати йому. Прогрес: `done` / усі, крім `cancelled`, у відсотках
округлено; скасовані показані окремо.

## Схема БД (`migrations/0001_init.sql`, `0002_team_workflow.sql`)

`users(id,email,password_hash,created_at)`, `projects(id,owner_id,name,created_at)`,
`project_members(project_id,user_id,joined_at)` — власник завжди учасник;
`tags(id,owner_id,name)`; `tasks(id,project_id,assignee_id,title,status,priority,due_at,created_at,updated_at)`;
`task_tags(task_id,tag_id)`; `idempotency_keys(user_id,key,request_hash,response_status,response_body)`.
Індекси: `tasks(project_id,status)`, `project_members(user_id)`.

Запити: створення задачі + `task_tags` + ключ ідемпотентності — одна транзакція; список задач із
тегами — один `SELECT` із `JOIN` і `json_agg` (без N+1); видалення проєкту — один `DELETE` із
каскадом. `GET /projects`, `/tasks` і `/projects/:id/progress` перевіряють членство.

## Наскрізна поведінка

- Кожен рядок JSON-логу містить `processId`; логи запиту мають той самий ID, що й заголовок
  `x-process-id` та поле помилки. Логуються також операції БД і їхній результат без паролів,
  `password_hash` і параметрів запитів. `userId` додається після автентифікації.
- `DATA_SOURCE=pg` на старті виконує `SELECT now()` і завершується з кодом 1, якщо БД недоступна.
- `NODE_ENV=production` без `JWT_SECRET` не стартує; дефолтний секрет лише для розробки.
- Паролі зберігаються як `scrypt`-хеш і не потрапляють у відповіді чи логи.

## Критерії приймання

- **B1.** `npm run check` проходить на `memory` і `pg`; `npm run check:flow` — 21 крок на
  обох джерелах без зміни routes/services.
- **B2.** `processId` є в кожному логові; для запиту всі його логи, включно з `db_query_result`,
  мають один ID; `x-process-id` у відповіді; `userId` у логах після входу.
- **B3.** Один глобальний обробник помилок; немає `try/catch` у routes/services, крім
  перетворення помилки JWT.
- **B4.** Той самий `Idempotency-Key` і тіло → та сама задача-знімок без дубля навіть після зміни
  статусу; інше тіло → 409.
- **B5.** `npm run test:retry` доводить: читання — до 3 спроб, write/transaction — лише безпечні
  коди; після вичерпання → 503 `DATA_SOURCE_UNAVAILABLE`.
- **B6.** Хеш пароля не в відповідях і логах.
- **B7.** Список задач із тегами виконує 1 SQL-запит (перевіряє `check:flow` на `pg`).
- **B8.** Критерії Завдання 1 A1–A9 лишаються чинними; Docker має сервіс `db` (PostgreSQL) і
  прогін на ньому.
- **B9.** Чужий проєкт, учасники, задачі й прогрес → 404; production без `JWT_SECRET` не стартує.
- **B10.** `DATA_SOURCE=pg` із недоступною БД завершується кодом 1 одразу після `SELECT now()`.

## Поза обсягом

Рефреш-токени, роли/запрошення, видалення учасника, пагінація, мутаційні й E2E-тести (Завдання 3),
CI/CD (Завдання 4).
