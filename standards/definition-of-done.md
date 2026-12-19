# Definition of Done (власний, taskflow)

Робота готова, коли виконано все:

1. `docs/taskN/spec.md` закомічено до передачі задачі AI; він має критерії прийняття.
2. `npm run check` проходить з нуля на чистому клоні (`npm ci && npm run check`), а
   `docker compose build` і `docker compose run --rm app npm run check` проходять у Docker.
3. Коміти за Conventional Commits; коміти з AI мають трейлер `Co-Authored-By`.
4. Слід AI: ключові промпти дослівно в `ai/`, зауваження студента закомічені.
5. Розбіжності «spec ↔ вихід AI» виправлено зміною spec, а не ручним патчем виходу.
6. Є ADR на кожне ключове рішення, чесний за `standards/adr-format.md`.
7. `docs/taskN/DEFENSE.md` — одна сторінка, написана студентом власноруч.
8. Репозиторій чистий (`standards/checks.md`), історія не переписана після показу.
9. Роботу здано в Classroom кнопкою «Здати».
