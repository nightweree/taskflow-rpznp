import { createHash } from 'node:crypto';
import { requireUserId } from '../context/index.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../errors/index.js';
import { logger } from '../logger/index.js';
import { hashPassword, verifyPassword } from './password.js';

const STATUS_ORDER = ['todo', 'in_progress', 'done'];

const publicUser = ({ id, email }) => ({ id, email });

export function createServices({ repos }) {
  const auth = {
    async register({ email, password }) {
      const user = await repos.users.create({
        email: email.trim().toLowerCase(),
        passwordHash: await hashPassword(password),
      });
      logger.info('user_registered', { newUserId: user.id });
      return publicUser(user);
    },
    async login({ email, password }) {
      const user = await repos.users.findByEmail(email.trim().toLowerCase());
      const valid = user && (await verifyPassword(password, user.passwordHash));
      if (!valid) throw new UnauthorizedError('Невірний email або пароль');
      logger.info('user_logged_in', { loggedUserId: user.id });
      return publicUser(user);
    },
  };

  const projects = {
    create: ({ name }) => repos.projects.create({ ownerId: requireUserId(), name }),
    list: () => repos.projects.listByOwner(requireUserId()),
    async remove(id) {
      const project = await repos.projects.findOwned(id, requireUserId());
      if (!project) throw new NotFoundError('Проєкт не знайдено');
      await repos.projects.remove(id);
      logger.info('project_removed', { projectId: id });
    },
  };

  const tags = {
    create: ({ name }) => repos.tags.create({ ownerId: requireUserId(), name }),
    list: () => repos.tags.listByOwner(requireUserId()),
  };

  const tasks = {
    async create(input, idempotencyKey) {
      const userId = requireUserId();
      const project = await repos.projects.findOwned(input.projectId, userId);
      if (!project) throw new NotFoundError('Проєкт не знайдено');

      const tagIds = [...new Set(input.tagIds ?? [])].sort();
      const found = await repos.tags.findManyOwned(userId, tagIds);
      if (found.length !== tagIds.length) throw new NotFoundError('Тег не знайдено');

      const task = {
        projectId: input.projectId,
        assigneeId: null,
        title: input.title.trim(),
        status: 'todo',
        priority: input.priority ?? 'medium',
        dueAt: input.dueAt ?? null,
      };
      const requestHash = createHash('sha256')
        .update(JSON.stringify({ task, tagIds }))
        .digest('hex');
      const idempotency = idempotencyKey ? { userId, key: idempotencyKey, requestHash } : null;

      const result = await repos.tasks.createWithTags({ task, tagIds, idempotency });
      logger.info(result.replayed ? 'task_create_replayed' : 'task_created', {
        taskId: result.task.id,
      });
      return result.task;
    },

    async changeStatus(id, status) {
      const ownerId = requireUserId();
      const task = await repos.tasks.findOwned(id, ownerId);
      if (!task) throw new NotFoundError('Задачу не знайдено');
      const distance = Math.abs(STATUS_ORDER.indexOf(status) - STATUS_ORDER.indexOf(task.status));
      if (distance !== 1) {
        throw new ConflictError(
          `Перехід ${task.status} → ${status} недопустимий`,
          'INVALID_STATUS_TRANSITION',
        );
      }
      const updated = await repos.tasks.updateStatus({ id, ownerId, status });
      logger.info('task_status_changed', { taskId: id, from: task.status, to: status });
      return updated;
    },

    list: (filter) => repos.tasks.list({ ownerId: requireUserId(), ...filter }),
  };

  return { auth, projects, tags, tasks };
}
