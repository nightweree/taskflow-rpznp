# spec — Завдання 1: структура taskflow

**Намір.** Трекер задач: користувач входить за email і паролем (JWT), веде проєкти,
у проєктах — задачі зі статусом, пріоритетом, дедлайном і тегами. Стек: Node.js,
Fastify, PostgreSQL із чистим SQL у репозиторіях. Джерело рішень — `ai/00-intent.md`.

## Компоненти й межі

| Шар          | Каталог            | Відповідає за                          | Може імпортувати             |
| ------------ | ------------------ | -------------------------------------- | ---------------------------- |
| routes       | `src/routes`       | HTTP: схеми запитів, коди відповідей   | services                     |
| services     | `src/services`     | бізнес-операції, доступ, транзакції    | repositories                 |
| repositories | `src/repositories` | SQL, мапінг рядків у об'єкти           | db                           |
| db           | `src/db`           | пул з'єднань, виконання запитів        | лише `pg`                    |
| config       | `src/config`       | читання змінних середовища             | будь-хто може імпортувати це |

Заборонено: routes → repositories/db/pg; services → fastify/pg/db; repositories → fastify,
routes, services; db → усе, окрім pg. Межі перевіряє `scripts/check-boundaries.mjs`.

## Дані й зв'язки

```mermaid
erDiagram
  USER ||--o{ PROJECT : owns
  PROJECT ||--o{ TASK : contains
  TASK }o--o{ TAG : "task_tags"
  USER ||--o{ TAG : owns
  USER ||--o{ TASK : "assigned to"
```

Поля: `USER(id, email, password_hash, created_at)`, `PROJECT(id, owner_id, name)`,
`TASK(id, project_id, assignee_id, title, status, priority, due_at, created_at)`,
`TAG(id, owner_id, name)`. Статус: `todo → in_progress → done`.

## Як оновлюються дані (ключові сценарії)

1. **Створення задачі:** route перевіряє тіло за схемою → service перевіряє, що проєкт
   належить користувачу → repository в одній транзакції вставляє `task` і рядки `task_tags`.
2. **Зміна статусу:** service дозволяє лише перехід на сусідній статус, інакше помилка
   домену; repository виконує `UPDATE ... WHERE id = $1`.
3. **Видалення проєкту:** service перевіряє власника; repository видаляє проєкт, задачі
   видаляються каскадом (`ON DELETE CASCADE`).

## Критерії прийняття

- A1. `npm run check` (формат, лінт, межі, збірка, smoke) завершується з кодом 0.
- A2. Git-hook відхиляє коміт із неформатованим кодом, порушенням меж або повідомленням не за
  Conventional Commits; `pre-push` запускає збірку і smoke-тест.
- A3. Жоден файл у `src/routes` не імпортує репозиторії чи `pg` (перевіряє A1).
- A4. Ідентифікатори сутностей — UUID-рядки; час — `timestamptz` (UTC).
- A5. Репозиторій чистий: без `node_modules/`, `dist/`, `.env`, файлів без розширення.
- A6. Пакет `pg` імпортується лише в `src/db`. Репозиторії працюють через `db`, не напряму.
- A7. Hooks увімкнено (`npm install` виконує `prepare`) до першого коміту коду; кожен
  коміт проходить pre-commit. Залежність має або імпортуватися в `src`, або бути позначеною
  тут як зарезервована: `pg` — для завдання 2.

## Поза обсягом цього завдання

Реалізація ендпоінтів, підключення до БД, міграції, автентифікація, тести, окрім smoke, CI/CD.
