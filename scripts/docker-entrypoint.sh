#!/bin/sh
# E2, E10: та сама послідовність на staging і prod.
#   1) schema — блокуюча: якщо впала, set -e зупиняє контейнер, трафік лишається на старій версії;
#   2) data та index — у фоні: довгий індекс не тримає старт і не впирається в таймаут деплою;
#   3) сервер; /health віддає 200 лише з робочою БД (E9). Seed тут не запускається.
set -e
node scripts/migrate.mjs schema
node scripts/migrate.mjs data,index &
exec node src/server.js
