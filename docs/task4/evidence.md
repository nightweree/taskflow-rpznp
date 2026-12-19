# Завдання 4 — докази реальних прогонів (19.12.2026)

Значення SHA нижче — знімок на момент перевірки. Після кожного наступного merge у `main` Render
передеплоює новий commit, тому актуальний SHA завжди повертає сам `/version`.

## Публічний staging

URL: <https://taskflow-staging-wtss.onrender.com>

```text
GET https://taskflow-staging-wtss.onrender.com/health
200 {"status":"ok"}

GET https://taskflow-staging-wtss.onrender.com/version
200 {"sha":"dd04a4e5d62232e469badb3f5e117410ae454572"}
```

Це SHA merge-коміту `dd04a4e` у `main` (PR #6). Render deployment
`dep-dcj0l2gae00c739urau0` для цього SHA має статус `success`.

## CI і CD на main

- CI на push у `main` для `dd04a4e`:
  <https://github.com/nightweree/taskflow-rpznp/actions/runs/50444476921> — `check`, `test`,
  `docker` успішні; `commits` пропущений, бо він тільки для pull_request.
- CD на push у `main` для `dd04a4e`:
  <https://github.com/nightweree/taskflow-rpznp/actions/runs/50444476978> — job
  `verify-staging` успішний: `/health` = 200, `/version` = `dd04a4e…`.
- PR #6 із виправленнями аудиту:
  <https://github.com/nightweree/taskflow-rpznp/pull/6> — CI
  <https://github.com/nightweree/taskflow-rpznp/actions/runs/50444378476> зелений
  (`commits`, `check`, `test`, `docker`), після цього звичайний merge.

## Захист main

Активний branch protection rule `main`: direct push заборонено навіть адміністратору
(`enforce_admins=true`), зміни лише через PR, `required_status_checks.strict=true`,
обов’язкові checks `commits`, `check`, `test`, `docker`.
Скопійована відповідь GitHub API — `evidence/branch-protection-main.json`.

![Branch protection main](evidence/branch-protection-main.webp)

## Аудит: навмисно червоний PR

PR #7 <https://github.com/nightweree/taskflow-rpznp/pull/7> навмисно додавав неправильно
відформатований `src/audit-broken-format.js` (коміт `d96798e`, локально `npm run format:check`
вийшов з кодом 1). Після цього PR закрито без merge, тестову гілку видалено.

Червоний прогін: <https://github.com/nightweree/taskflow-rpznp/actions/runs/50444611748>
— job `check` failed на кроці `npm run check` (підкрок `format:check`);
<https://github.com/nightweree/taskflow-rpznp/actions/runs/50444611748/job/155648657977>.
Інші required jobs `commits`, `test`, `docker` пройшли. GitHub показував
`mergeable_state=blocked`: кнопка Merge pull request недоступна.

![Червоний CI і заблокований merge](evidence/red-ci-blocked.webp)

## Локальні перевірки після виправлень

- `npm run check` — exit 0.
- `npm test` — **102 unit + 17 integration + 6 e2e**, усі pass.
- `docker compose build` і `docker compose run --rm app npm run check` — exit 0 (dev stage).
- Production runtime локально: `GET /health` 200 із реальним `SELECT 1` до PostgreSQL,
  `GET /version` повертає переданий SHA; після виправлення без явного `DATA_SOURCE`
  production також типово використовує `pg`.
