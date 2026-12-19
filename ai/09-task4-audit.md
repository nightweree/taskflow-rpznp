# Завдання 4 — журнал власного аудиту

Це фактичні спостереження з реальних запусків під час відновлення 19.12.2026. Власний відгук
студента після перевірки staging і PR #7 — у `ai/10-task4-review.md`; він підтвердив усі три
знахідки й назвав найважливішою тихий memory-дефолт production-контейнера.

## 1. Staging віддавав `/version` з `sha: unknown`

Після першого деплою Render на commit `bd882b2` публічний запит:

```text
GET https://taskflow-staging-wtss.onrender.com/version
200 {"sha":"unknown"}
```

Очікування E6: SHA задеплоєного коміту. Причина: `Dockerfile` задає build-arg `GIT_SHA` з
дефолтом `unknown`, а Render не передає його як build-arg; натомість Render сам виставляє
`RENDER_GIT_COMMIT` (https://render.com/docs/environment-variables).

Виправлення: `b24810d` — брати `RENDER_GIT_COMMIT`, якщо `GIT_SHA` порожній або `unknown`.
Доданий e2e-тест запускає production-процес із `GIT_SHA=unknown` та `RENDER_GIT_COMMIT` і
перевіряє `/version`.

## 2. Production-контейнер без `DATA_SOURCE` віддавав health 200 із memory-заглушкою

Локальний запуск runtime-образу без `DATA_SOURCE`:

```text
server_started ... "dataSource":"memory"
GET /health → 200 {"status":"ok"}
```

Це суперечить E9: у production readiness не має бути успішним без БД. У Render Blueprint
`DATA_SOURCE=pg` задано явно, тому staging був правильний, але сам образ мав небезпечний
дефолт. Після запуску з `DATA_SOURCE=pg` у логах був реальний `SELECT 1` і `/health` 200.

Виправлення: `7d91358` — `NODE_ENV=production` типово використовує `pg`; доданий e2e-тест
перевіряє `dataSource=pg` без явного `DATA_SOURCE`.

## 3. Перевірка готовності після відновлення Task 2

Після merge з `test/integration/api.test.js` старий тест Task 4 очікував, що сервер стартує з
недоступною БД і лише потім віддає 503. Це суперечило відновленій вимозі Task 2: fail-fast
на старті. Прогін `npm test` падав на `connect ECONNREFUSED`.

Виправлення: `864c95a` — сервер надалі fail-fast на старті (це перевірено окремим тестом), а
контракт 503 перевіряється через збій readiness-перевірки у `buildApp`; тест більше не
вимагає працювати з недоступною БД.
