# 0010. Render будує Dockerfile з main; staging перевіряється окремим CD

- **Status**: accepted (перевірено реальним деплоєм staging 19.12.2026)
- **Date**: 2026-12-19

## Context

Завдання 4: CI блокує мердж, коміт у `main` сам доїжджає на публічний staging. Попередня
спроба мала workflow, які ніколи не деплоили: `main` був незахищений, staging не існував.
Потрібно вибрати хостинг, спосіб доставки образу й схему міграцій без простою.

## Decision Drivers

- Студент обрав безкоштовний Render із PostgreSQL; платні альтернативи не потрібні.
- Студент обрав, щоб Render сам збирав образ із `Dockerfile`: простіше й менше секретів.
- `cd.yml` має реально запускатися на `main` і перевіряти `/health` та `/version`, щоб було
  видно, що CD працює.
- У CI не повинно бути доступу до staging/prod БД і SSH; міграції — при старті контейнера.
- Довгий індекс не має блокувати старт, а стара версія працює на новій схемі (expand-only).

## Considered Options

- **Render збирає `Dockerfile` з `main`** — плюси: один сервіс, немає GHCR-credentials і deploy
  hook; мінуси: збірка на боці Render, а CD-workflow лише спостерігає результат.
- **GHCR-образ + Render deploy hook з `imgURL`** — плюси: видно окремий крок публікації образу;
  мінуси: реєстр, credential для Render і більше ручних секретів.
- **SSH із GitHub Actions на сервер** — заборонено умовою.
- **Усі міграції одним кроком до старту** — просто, але довгий індекс блокує деплой і дає цикл
  «таймаут → падіння → рестарт».
- **Фази schema → data → index під `pg_advisory_lock`** — обрано; schema блокуюча до старту,
  data й index у фоні, індекси лише `CONCURRENTLY`.

## Decision

- CI (`.github/workflows/ci.yml`) має джоби `commits`, `check`, `test`, `docker`.
- Branch protection для `main`: обов’язкові PR і чотири required checks; direct push заборонено.
- `render.yaml`: web service `taskflow-staging` типу `docker` збирає `./Dockerfile` з `main`
  (`autoDeployTrigger: commit`), health check — `/health`; БД `taskflow-staging-db` створюється
  Blueprint-ом; `DATABASE_URL`, `JWT_SECRET`, `DATA_SOURCE=pg`, `NODE_ENV=production` задані.
- `.github/workflows/cd.yml` запускається на push у `main`, не має секретів БД і до 20 хв
  опитує публічний `GET /version` (очікує SHA коміту) та `GET /health` (200).
- `Dockerfile` багатостадійний: `dev` для локальних перевірок, `runtime` без dev-залежностей.
  Entrypoint виконує `schema` до старту, `data` та `index` — у фоні, потім `src/server.js`.
- `check:migrations` не пропускає destructive schema-зміни; історія міграцій консолідована в
  початкову expand-схему до першого деплою.

## Consequences

- Добре: мінімум секретів (лише змінна `STAGING_URL`), немає SSH і доступу до staging БД з CI;
  кожен push у захищений `main` деплоїться, а cd-job доводить відповідність SHA і здоров’я.
- Погано: Render збирає образ повторно й може бути повільнішим за GHCR; вільний інстанс
  засинає без трафіку, тому перше відкриття може бути довшим.
- Ризик: `autoDeployTrigger: commit` не чекає на CI у `main`; тому захист PR і required checks
  є єдиним бар’єром, який не дає потрапити зламаному коміту в `main`.

## Реальний результат

- Render Blueprint `taskflow-rpznp-staging` створив PostgreSQL `taskflow-staging-db` і web
  service `taskflow-staging` та задеплоїв `main`.
- `https://taskflow-staging-wtss.onrender.com/health` → 200; `/version` → SHA коміту
  `dd04a4e5d62232e469badb3f5e117410ae454572`.
- CD run `50444476978` завершився успішно; докази й червоний PR — у `docs/task4/evidence.md`.
