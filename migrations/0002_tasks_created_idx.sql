-- Task 5 (D7): пагінація сортує за (created_at, id); індекс дозволяє віддати першу
-- сторінку без сортування всіх задач. Структурна міграція окремо від даних.
CREATE INDEX tasks_created_idx ON tasks (created_at, id);
