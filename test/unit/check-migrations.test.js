import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkMigration } from '../../scripts/check-migrations.mjs';

test('schema: нова таблиця з індексом і нова колонка — дозволено', () => {
  const sql = `CREATE TABLE notes (id int PRIMARY KEY, task_id int);
CREATE INDEX notes_task_idx ON notes (task_id);
ALTER TABLE tasks ADD COLUMN note text;`;
  assert.deepEqual(checkMigration('schema', sql), []);
});

test('schema: DROP, RENAME, зміна типу, SET NOT NULL — заборонено', () => {
  for (const sql of [
    'ALTER TABLE tasks DROP COLUMN title;',
    'ALTER TABLE tasks RENAME COLUMN title TO name;',
    'ALTER TABLE tasks ALTER COLUMN title TYPE varchar(50);',
    'ALTER TABLE tasks ALTER COLUMN title SET DATA TYPE varchar(50);',
    'ALTER TABLE tasks ALTER COLUMN due_at SET NOT NULL;',
  ]) {
    assert.equal(checkMigration('schema', sql).length, 1, sql);
  }
});

test('schema: індекс на наявній таблиці — у index/', () => {
  const [problem] = checkMigration('schema', 'CREATE INDEX tasks_title_idx ON tasks (title);');
  assert.match(problem, /migrations\/index/);
});

test('schema: коментар зі словом DROP не рахується', () => {
  assert.deepEqual(checkMigration('schema', '-- не DROP\nALTER TABLE t ADD COLUMN x int;'), []);
});

test('data: DDL заборонено, UPDATE дозволено', () => {
  assert.deepEqual(checkMigration('data', "UPDATE tasks SET priority = 'medium';"), []);
  assert.equal(checkMigration('data', 'ALTER TABLE tasks ADD COLUMN x int;').length, 1);
});

test('index: лише CONCURRENTLY IF [NOT] EXISTS', () => {
  assert.deepEqual(
    checkMigration(
      'index',
      'DROP INDEX CONCURRENTLY IF EXISTS a;\nCREATE INDEX CONCURRENTLY IF NOT EXISTS a ON t (x);',
    ),
    [],
  );
  assert.equal(checkMigration('index', 'CREATE INDEX a ON t (x);').length, 1);
  assert.equal(checkMigration('index', 'CREATE INDEX CONCURRENTLY a ON t (x);').length, 1);
});
