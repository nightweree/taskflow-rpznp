import { runWithContext, setUser } from '../../src/context/index.js';
import { setLogSink } from '../../src/logger/index.js';

export const USER_ID = '11111111-1111-4111-8111-111111111111';
export const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
export const TAG_A = '33333333-3333-4333-8333-333333333333';
export const TAG_B = '44444444-4444-4444-8444-444444444444';

export const logLines = [];
setLogSink((line) => logLines.push(JSON.parse(line)));

// Виконує fn як авторизований користувач (або без нього), як це робить HTTP-hook.
export function asUser(fn, userId = USER_ID) {
  return runWithContext({}, () => {
    if (userId) setUser(userId);
    return fn();
  });
}

// Заглушка репозиторіїв, що записує виклики. Поведінку задають перевизначенням.
export function makeRepos(overrides = {}) {
  const calls = [];
  const record =
    (name, impl) =>
    async (...args) => {
      calls.push([name, ...args]);
      return impl(...args);
    };
  const repos = {
    projects: {
      findAccessible: record('projects.findAccessible', async () => ({ id: PROJECT_ID })),
      isMember: record('projects.isMember', async () => true),
      ...overrides.projects,
    },
    tags: {
      findManyOwned: record('tags.findManyOwned', async (_owner, ids) => ids.map((id) => ({ id }))),
      ...overrides.tags,
    },
    tasks: {
      createWithTags: record('tasks.createWithTags', async ({ task }) => ({
        task: { id: 'task-1', ...task },
        replayed: false,
      })),
      findAccessible: record('tasks.findAccessible', async () => null),
      updateStatus: record('tasks.updateStatus', async ({ id, status }) => ({ id, status })),
      list: record('tasks.list', async () => []),
      ...overrides.tasks,
    },
  };
  return { repos, calls };
}
