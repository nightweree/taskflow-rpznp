# spec — Завдання 4: CI/CD і розгортання

**Намір.** Кожна зміна перевіряється автоматично, брудний PR не можна змерджити, а коміт у
`main` сам доїжджає на публічний staging. Рішення студента: `ai/08-task4-recovery.md`.
Попередні spec: `docs/task1`–`docs/task3`.

## Компоненти

| Компонент | Що робить | Доступ |
| --- | --- | --- |
| `.github/workflows/ci.yml` | PR і push у `main`: `commits`, `check`, `test`, `docker` | тимчасова тестова БД, без секретів |
| `.github/workflows/cd.yml` | після push у `main` опитує публічний `/version` і `/health` | лише `vars.STAGING_URL` |
| `render.yaml` | Render збирає `Dockerfile` з `main`, створює PostgreSQL, health check `/health` | Render runtime і БД staging |
| `Dockerfile` | multi-stage: `dev` для перевірок, `runtime` без dev-залежностей, entrypoint із міграціями | — |
| `migrations/{schema,data,index}` | фази міграцій; seed окремо | — |

## Критерії приймання

- E1. `Dockerfile`: production-стадія без dev-залежностей, процес не від root, в образі немає
  `.git`, `.env`, тестів; `dev`-стадія обслуговує локальний `docker compose`.
- E2. Контейнер при старті застосовує schema-міграції тим самим раннером, що й локально; якщо
  schema впала, сервер не стартує. Той самий entrypoint на staging і prod.
- E3. CI на PR і push у `main`: `commits` перевіряє Conventional Commits, `check` — `npm run check`,
  `test` — `npm test` із PostgreSQL, `docker` — збірку production-образу.
- E4. Мердж у `main` без зеленого CI заблоковано branch protection: обов’язкові PR і required
  checks `commits`, `check`, `test`, `docker`; direct push заборонено навіть адміністратору.
- E5. CD: після push у `main` Render сам збирає `Dockerfile` (`autoDeployTrigger: commit`) і
  деплоить `taskflow-staging`; `.github/workflows/cd.yml` запускається на `main`, секретів БД
  і SSH не має, до 20 хв чекає `/version` == SHA коміту та `/health` == 200.
- E6. `GET /version` на staging повертає SHA задеплоєного коміту; e2e перевіряє його на
  зібраному сервері.
- E7. Аудит: є реальний червоний прогін CI на PR із навмисним порушенням та посилання на
  зелений прогін; branch protection видно в налаштуваннях.
- E8. Критерії A–C (`npm run check`, `npm test`, мутаційний звіт) лишаються чинними.
- E9. `/health` віддає 200 лише коли БД працює; інакше 503 `DATA_SOURCE_UNAVAILABLE`. Render
  перемикає трафік на нову версію лише після успішного health check, до того працює стара.
- E10. Міграції — окремі фази: `schema` (до старту, `lock_timeout` 5 с), `data` й `index` (у
  фоні, без таймауту; індекси лише `CONCURRENTLY`). Seed — окремо `npm run seed`, не в образі.
- E11. Паралельні раннери не застосовують файл двічі: кожна фаза бере `pg_advisory_lock`.
- E12. Стара версія працює на новій схемі під час blue-green, тому schema-міграції лише
  expand; `DROP`, `RENAME`, зміна типу заборонені й ловляться `npm run check:migrations`.

## Поза обсягом

Прод-середовище (лише staging, механізм той самий), моніторинг і алерти, відкат міграцій,
кілька реплік.
