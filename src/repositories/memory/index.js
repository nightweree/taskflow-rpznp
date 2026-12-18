import { randomUUID } from 'node:crypto';
import { ConflictError } from '../../errors/index.js';
import { seed } from './seed.js';

const now = () => new Date().toISOString();

export function createMemoryRepositories({ withSeed = true } = {}) {
  const data = {
    users: withSeed ? structuredClone(seed.users) : [],
    projects: withSeed ? structuredClone(seed.projects) : [],
    tags: withSeed ? structuredClone(seed.tags) : [],
    tasks: withSeed ? structuredClone(seed.tasks) : [],
    idempotency: new Map(),
  };

  const tagsById = () => new Map(data.tags.map((tag) => [tag.id, tag]));

  function view(task) {
    const byId = tagsById();
    const { tagIds, ...rest } = task;
    return {
      ...rest,
      tags: tagIds.map((id) => ({ id, name: byId.get(id)?.name })),
    };
  }

  return {
    system: {
      async ping() {},
    },
    users: {
      async create({ email, passwordHash }) {
        if (data.users.some((user) => user.email === email)) {
          throw new ConflictError('Email уже зайнятий', 'EMAIL_TAKEN');
        }
        const user = { id: randomUUID(), email, passwordHash, createdAt: now() };
        data.users.push(user);
        return user;
      },
      async findByEmail(email) {
        return data.users.find((user) => user.email === email) ?? null;
      },
    },

    projects: {
      async create({ ownerId, name }) {
        const project = { id: randomUUID(), ownerId, name, createdAt: now() };
        data.projects.push(project);
        return project;
      },
      async listByOwner(ownerId) {
        return data.projects.filter((project) => project.ownerId === ownerId);
      },
      async findOwned(id, ownerId) {
        return data.projects.find((p) => p.id === id && p.ownerId === ownerId) ?? null;
      },
      async remove(id) {
        data.projects = data.projects.filter((project) => project.id !== id);
        data.tasks = data.tasks.filter((task) => task.projectId !== id);
      },
    },

    tags: {
      async create({ ownerId, name }) {
        if (data.tags.some((tag) => tag.ownerId === ownerId && tag.name === name)) {
          throw new ConflictError('Тег із такою назвою вже є', 'TAG_EXISTS');
        }
        const tag = { id: randomUUID(), ownerId, name };
        data.tags.push(tag);
        return tag;
      },
      async listByOwner(ownerId) {
        return data.tags.filter((tag) => tag.ownerId === ownerId);
      },
      async findManyOwned(ownerId, ids) {
        return data.tags.filter((tag) => tag.ownerId === ownerId && ids.includes(tag.id));
      },
    },

    tasks: {
      async createWithTags({ task, tagIds, idempotency }) {
        const storeKey = idempotency ? `${idempotency.userId}:${idempotency.key}` : null;
        if (storeKey && data.idempotency.has(storeKey)) {
          const stored = data.idempotency.get(storeKey);
          if (stored.requestHash !== idempotency.requestHash) {
            throw new ConflictError(
              'Idempotency-Key уже використано з іншим тілом',
              'IDEMPOTENCY_KEY_REUSED',
            );
          }
          return { task: stored.response, replayed: true };
        }
        const row = { ...task, id: randomUUID(), createdAt: now(), updatedAt: now(), tagIds };
        data.tasks.push(row);
        const response = view(row);
        if (storeKey)
          data.idempotency.set(storeKey, { requestHash: idempotency.requestHash, response });
        return { task: response, replayed: false };
      },
      async findOwned(id, ownerId) {
        const row = data.tasks.find((task) => task.id === id);
        if (!row) return null;
        const owned = data.projects.some((p) => p.id === row.projectId && p.ownerId === ownerId);
        return owned ? view(row) : null;
      },
      async updateStatus({ id, status }) {
        const row = data.tasks.find((task) => task.id === id);
        row.status = status;
        row.updatedAt = now();
        return view(row);
      },
      async list({ ownerId, projectId, status, tagId, limit = 50, offset = 0 }) {
        const owned = new Set(data.projects.filter((p) => p.ownerId === ownerId).map((p) => p.id));
        return data.tasks
          .filter((task) => owned.has(task.projectId))
          .filter((task) => !projectId || task.projectId === projectId)
          .filter((task) => !status || task.status === status)
          .filter((task) => !tagId || task.tagIds.includes(tagId))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          .slice(offset, offset + limit)
          .map(view);
      },
    },
  };
}
