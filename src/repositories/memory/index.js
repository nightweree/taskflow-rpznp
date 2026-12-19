import { randomUUID } from 'node:crypto';
import { ConflictError } from '../../errors/index.js';
import { seed } from './seed.js';

const now = () => new Date().toISOString();

export function createMemoryRepositories({ withSeed = true } = {}) {
  const data = {
    users: withSeed ? structuredClone(seed.users) : [],
    projects: withSeed ? structuredClone(seed.projects) : [],
    projectMembers: withSeed ? structuredClone(seed.projectMembers) : [],
    tags: withSeed ? structuredClone(seed.tags) : [],
    tasks: withSeed ? structuredClone(seed.tasks) : [],
    idempotency: new Map(),
  };

  const tagsById = () => new Map(data.tags.map((tag) => [tag.id, tag]));
  const isMember = (projectId, userId) =>
    data.projectMembers.some(
      (member) => member.projectId === projectId && member.userId === userId,
    );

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
        data.projectMembers.push({ projectId: project.id, userId: ownerId, joinedAt: now() });
        return project;
      },
      async listForUser(userId) {
        const memberProjectIds = new Set(
          data.projectMembers
            .filter((member) => member.userId === userId)
            .map((member) => member.projectId),
        );
        return data.projects.filter((project) => memberProjectIds.has(project.id));
      },
      async findOwned(id, ownerId) {
        return data.projects.find((p) => p.id === id && p.ownerId === ownerId) ?? null;
      },
      async findAccessible(id, userId) {
        const project = data.projects.find((p) => p.id === id) ?? null;
        return project && isMember(id, userId) ? project : null;
      },
      async isMember(projectId, userId) {
        return isMember(projectId, userId);
      },
      async addMember({ projectId, userId }) {
        if (isMember(projectId, userId)) {
          throw new ConflictError('Користувач уже є учасником проєкту', 'ALREADY_MEMBER');
        }
        const membership = { projectId, userId, joinedAt: now() };
        data.projectMembers.push(membership);
        return membership;
      },
      async listMembers(projectId) {
        return data.projectMembers
          .filter((member) => member.projectId === projectId)
          .map((member) => {
            const user = data.users.find((candidate) => candidate.id === member.userId);
            return { id: member.userId, email: user.email, joinedAt: member.joinedAt };
          })
          .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.email.localeCompare(b.email));
      },
      async getProgress(projectId) {
        const tasks = data.tasks.filter((task) => task.projectId === projectId);
        const cancelled = tasks.filter((task) => task.status === 'cancelled').length;
        const active = tasks.filter((task) => task.status !== 'cancelled');
        const done = active.filter((task) => task.status === 'done').length;
        return {
          done,
          total: active.length,
          percent: active.length === 0 ? 0 : Math.round((done / active.length) * 100),
          cancelled,
        };
      },
      async remove(id) {
        data.projects = data.projects.filter((project) => project.id !== id);
        data.projectMembers = data.projectMembers.filter((member) => member.projectId !== id);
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
        if (storeKey) {
          data.idempotency.set(storeKey, { requestHash: idempotency.requestHash, response });
        }
        return { task: response, replayed: false };
      },
      async findAccessible(id, userId) {
        const row = data.tasks.find((task) => task.id === id);
        return row && isMember(row.projectId, userId) ? view(row) : null;
      },
      async updateStatus({ id, userId, status, from }) {
        const row = data.tasks.find((task) => task.id === id);
        if (!row || !isMember(row.projectId, userId) || row.status !== from) return null;
        row.status = status;
        row.updatedAt = now();
        return view(row);
      },
      async list({ userId, projectId, status, tagId, limit = 50, offset = 0 }) {
        const accessible = new Set(
          data.projectMembers
            .filter((member) => member.userId === userId)
            .map((member) => member.projectId),
        );
        return data.tasks
          .filter((task) => accessible.has(task.projectId))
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
