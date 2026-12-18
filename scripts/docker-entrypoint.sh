#!/bin/sh
# E2: міграції тим самим раннером; якщо впали — контейнер не стартує (set -e).
set -e
node scripts/migrate.mjs
exec node src/server.js
