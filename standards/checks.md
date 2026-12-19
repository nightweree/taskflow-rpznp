# Перелік перевірок

| Перевірка        | Команда                   | Де запускається                 |
| ---------------- | ------------------------- | ------------------------------- |
| Формат           | `npm run format:check`    | pre-commit, `npm run check`     |
| Лінтер           | `npm run lint`            | pre-commit, `npm run check`     |
| Межі шарів       | `npm run check:boundaries`| pre-commit, `npm run check`     |
| Тести меж        | `npm run test:boundaries` | pre-commit, `npm run check`     |
| Тести ретраїв    | `npm run test:retry`      | pre-commit, `npm run check`     |
| Формат коміту    | `scripts/check-commit-msg.mjs` | commit-msg hook            |
| Збірка           | `npm run build`           | pre-push, `npm run check`       |
| Smoke-тест       | `npm run test:smoke`      | pre-push, `npm run check`       |
| Прогін API       | `npm run check:flow`      | `npm run check` (memory)        |
| Прогін із БД     | `npm run migrate` і `DATA_SOURCE=pg npm run check:flow` | перед передачею |
| Docker-збірка    | `docker compose build`    | перед передачею, `npm run check` у контейнері |
| Docker-перевірка | `docker compose run --rm app npm run check` | перед передачею |
| Чистота репо     | `.gitignore` + огляд      | перед здачею                    |
