# spec — Завдання 1: фундамент і структура taskflow

**Намір.** Taskflow — трекер задач для студентів і невеликих команд. Головна цінність —
задачі, дедлайни й пріоритети 1–3 не губляться в нотатках; також видно виконавця, етап і
прогрес. Вхід студента — `ai/00-intent.md`.

## Компоненти й межі

| Шар | Каталог | Відповідає за | Внутрішні залежності |
| --- | --- | --- | --- |
| routes | `src/routes` | HTTP, схеми, коди | services, config |
| services | `src/services` | бізнес-операції, права, транзакції | repositories, config |
| repositories | `src/repositories` | SQL, мапінг | db, config |
| db | `src/db` | пул, виконання запитів | pg, config |
| config | `src/config` | змінні середовища | — |

Заборонені напрямки: `routes → repositories/db/pg`, `services → fastify/pg/db`,
`repositories → fastify/routes/services`, `db → fastify/routes/services/repositories`.
`config` може імпортувати будь-хто; `pg` — лише в `src/db`. Межі перевіряє
`scripts/check-boundaries.mjs`: він ловить `import`, динамічний `import()` і `export … from`,
а негативні тести підтверджують блокування.

**Запуск.** Node.js 20+, Fastify, PostgreSQL із `pg` (SQL лише в repositories). Docker:
`Dockerfile` і `compose.yaml`; `docker compose build`, `docker compose run --rm app npm run check`
та запуск застосунку в контейнері. У Завданні 1 БД не підключається — вона для наступних завдань.

## Дані й зв'язки

```mermaid
erDiagram
  USER ||--o{ PROJECT : owns
  USER ||--o{ PROJECT_MEMBER : joins
  PROJECT ||--o{ PROJECT_MEMBER : has
  PROJECT ||--o{ TASK : contains
  USER ||--o{ TASK : "assigned to"
  USER ||--o{ TAG : owns
  TASK }o--o{ TAG : task_tags
```

`USER(id, email UNIQUE, password_hash, created_at)`;
`PROJECT(id, owner_id, name, created_at)`;
`PROJECT_MEMBER(project_id, user_id, joined_at)` — власник завжди учасник;
`TASK(id, project_id, assignee_id NULL, title, status, priority, due_at NULL, created_at, updated_at)`;
`TAG(id, owner_id, name)`; `TASK_TAG(task_id, tag_id)`.
`id` — UUID; час — `timestamptz` UTC. `priority`: 1 — найвищий, 2 — середній, 3 — низький.
`status`: `todo`, `in_progress`, `review`, `done`, `cancelled`. `assignee_id`, якщо задано, —
лише учасник проєкту.

Переходи: `todo → in_progress → review → done`; `review → in_progress` — на доопрацювання;
`todo | in_progress | review → cancelled`. `done` і `cancelled` кінцеві. Прогрес проєкту:
`done` поділити на всі задачі, крім `cancelled`, і показати як «3 із 5 зроблено (60%)»;
скасовані показані окремо. Якщо активних задач немає — «0 із 0 (0%)».

## Як оновлюються дані

1. **Команда.** Власник додає учасника; сервіс перевіряє, що користувач існує. Проєкт і задачі
   бачать лише його власник і учасники.
2. **Створення задачі.** route перевіряє тіло → service перевіряє доступ і виконавця-учасника →
   repository в транзакції вставляє `task` і `task_tags`.
3. **Зміна статусу.** service перевіряє доступ і дозволений перехід; repository оновлює `status`
   та `updated_at`.
4. **Видалення проєкту.** лише власник; repository видаляє проєкт, задачі, учасників і `task_tags`
   — каскадом.
5. **Прогрес.** не зберігається окремо: читається з задач проєкту, тому не розходиться з даними.

## Критерії приймання

- **A1.** Чистий клон із типовими налаштуваннями Git на Windows і Linux: `npm ci && npm run check`
  → код 0; формат, лінт, межі, збірка і smoke проходять. У репозиторії зафіксовано LF.
- **A2.** Git-hooks: pre-commit блокує неформатований код, помилку лінтера й порушення меж;
  commit-msg — не-Conventional Commits; pre-push запускає збірку і smoke.
- **A3.** Перевірка меж ловить заборонені `import`, `export … from` і динамічний `import()`;
  негативні тести це доводять.
- **A4.** Модель має п'ять статусів, дозволені переходи, priority 1–3, UUID, `timestamptz`,
  учасників проєкту; прогрес не враховує `cancelled`.
- **A5.** Репозиторій чистий: без `node_modules/`, `dist/`, `.env`, логів.
- **A6.** `pg` імпортується лише в `src/db`; repositories працюють через `db`. `pg` поки не
  імпортується і зарезервований для Завдання 2.
- **A7.** `npm ci` вмикає hooks у git-клоні; без Git або поза git-клоном (у контейнері) `prepare`
  завершується успішно й hooks не налаштовує.
- **A8.** `docker compose build` проходить; `docker compose run --rm app npm run check` → код 0;
  піднятий контейнер віддає `GET /health` → 200 і `GET /version` → SHA з `GIT_SHA`.
- **A9.** У Завданні 1 реалізовано лише скелет: `GET /health` → `{ "status": "ok" }`, `GET /version`.

## Поза обсягом

Реалізація продукту: реєстрація, JWT, CRUD проєктів/задач/тегів, реальна БД, міграції, тести
бізнес-логіки, CI/CD. Вони — у наступних завданнях.
