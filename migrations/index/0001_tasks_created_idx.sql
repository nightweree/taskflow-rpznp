-- Task 5 (D7, D8): пагінація сортує за (created_at, id); індекс дозволяє віддати першу
-- сторінку без сортування всіх задач. Будується у фоні, не блокуючи записів у tasks.
CREATE INDEX CONCURRENTLY IF NOT EXISTS tasks_created_idx ON tasks (created_at, id);
