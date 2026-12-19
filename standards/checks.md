# Перелік перевірок

| Перевірка        | Команда                   | Де запускається                 |
| ---------------- | ------------------------- | ------------------------------- |
| Формат           | `npm run format:check`    | pre-commit, `npm run check`     |
| Лінтер           | `npm run lint`            | pre-commit, `npm run check`     |
| Межі шарів       | `npm run check:boundaries`| pre-commit, `npm run check`     |
| Тести меж        | `npm run test:boundaries` | pre-commit, `npm run check`     |
| Формат коміту    | `scripts/check-commit-msg.mjs` | commit-msg hook            |
| Збірка           | `npm run build`           | pre-push, `npm run check`       |
| Smoke-тест       | `npm run test:smoke`      | pre-push, `npm run check`       |
| Чистота репо     | `.gitignore` + огляд      | перед здачею                    |
