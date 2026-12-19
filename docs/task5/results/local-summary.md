# Локальні заміри Task 5 (19.12.2026)

Машина: Acer Nitro ANV15-51, Intel Core i5-13420H (8 ядер / 12 потоків), 15.7 ГБ RAM,
Windows 11 (NT 10.0.26200), Node.js 24.22.3, Docker 29.10.2. PostgreSQL 16 працював у
Docker Desktop на цій самій машині. Застосунок — окремий процес Node.

Дані: 1 користувач, 20 проєктів, 200 тегів, 50 000 задач, 100 000 task_tags; `perf@taskflow.dev`
є учасником усіх 20 проєктів. Перед кожним прогоном виконувався `npm run perf:seed`.
`autocannon`: 32 з’єднання, 10 с на сценарій. SHA у JSON — `e41d256f9e7e79af1680c1a8baedee81f9fe41f6`.

## Три повтори на локальній машині

Значення p95/p99 — мс; req/s — середнє трьох прогонів і розмах у дужках. Сирі запуски:
`local-p95-1.json`, `local-p95-2.json`, `local-p95-3.json`.

| Сценарій | req/s | p50 | p95 | p99 | CPU, % одного ядра | RSS після, МБ | Відповідь, КБ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S1a `GET /tasks` | 988.7 (985–993) | 31 | 36–37 | 41–45 | 115–117 | 132–133 | 21.1–21.2 |
| S1b `GET /tasks?projectId=…&status=todo` | 1005.3 (987–1020) | 31–32 | 33–34 | 34–35 | 111–112 | 134–135 | 21.0 |
| S1c `GET /projects` | 3150.3 (3147–3154) | 9–10 | 11 | 12 | 111–112 | 186–188 | 3.3 |
| S2 `POST /tasks` | 826.0 (824–829) | 38 | 42 | 44–45 | 90–101 | 190–191 | 0.6 |
| S3 `POST /auth/login` | 87.7 (86–91) | 346–368 | 367–384 | 372–416 | 411–416 | 75–188 | 0.4 |

У всіх прогонах `errors=0`, `non2xx=0`. CPU може бути >100 %, бо це сума CPU усіх потоків
процесу Node щодо одного ядра; на логіні scrypt паралельно працює в libuv thread pool.
RSS — знімок наприкінці сценарію, тому для S3 він залежить від моменту GC.

## Профіль і БД

- `npm run profile -- --label local-profile-final` створив справжній `.cpuprofile` (1.16 МБ);
  `node scripts/perf/top.mjs` → `cpu-top-local.txt`; `local-profile-final.json` має SHA
  `e41d256…`. У профілі всього прогону 27.4 % — idle; серед self-time: `writeBuffer` 5.4 %,
  `iso()` 5.4 %, `parseDate` 4.8 %, `writev` 4.7 %, `logger.write` 3.7 %,
  Fastify `serialize` 3.2 %. Тобто після пагінації основна вартість —
  серіалізація 50 задач і мережеві буфери, а не очікування на БД.
- `explain-local-paginated.txt`: план `Limit 50` → `Index Scan using tasks_created_idx` на
  `tasks (created_at,id)`, execution time **2.68 ms** (cold-ish cache, shared hit=359).
  До індексу старий план сортував увесь набір; історичні плани лежать у `explain-*.txt`.
- `ANALYZE` підтвердив 50 000 tasks, 100 000 task_tags, 20 projects, 200 tags; на `tasks` є
  `tasks_created_idx (created_at, id)` та `tasks_project_status_idx (project_id, status)`.

## Порівняння зі старим baseline

Старий baseline (`baseline.json`) знято 17.12 на іншому середовищі до змін: S1a 5 req/s,
p50 2331 мс, p97.5 9605 мс, 21.2 МБ відповіді, 4 errors і 39 non2xx. Локальні повтори вище
показують уже оптимізований стан на цій машині. Це не ізольоване A/B на однаковому залізі:
 baseline збережено як історичний доказ первинного вузького місця, а локальні запуски
підтверджують відтворюваність вимірювань і виконання цілі D7 (<200 мс, <100 КБ).
