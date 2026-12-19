import { createHash } from 'node:crypto';
import { requireUserId } from '../context/index.js';
import {
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../errors/index.js';
import { logger } from '../logger/index.js';
import { hashPassword, verifyPassword } from './password.js';

const STATUS_TRANSITIONS = {
  todo: ['in_progress', 'cancelled'],
  in_progress: ['review', 'cancelled'],
  review: ['done', 'in_progress', 'cancelled'],
  done: [],
  cancelled: [],
};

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
    list: () => repos.projects.listForUser(requireUserId()),
    async remove(id) {
      const project = await repos.projects.findOwned(id, requireUserId());
      if (!project) throw new NotFoundError('Проєкт не знайдено');
      await repos.projects.remove(id);
      logger.info('project_removed', { projectId: id });
    },
    async addMember(projectId, email) {
      const ownerId = requireUserId();
      const project = await repos.projects.findOwned(projectId, ownerId);
      if (!project) throw new NotFoundError('Проєкт не знайдено');
      const user = await repos.users.findByEmail(email.trim().toLowerCase());
      if (!user) throw new NotFoundError('Користувача не знайдено');
      const member = await repos.projects.addMember({ projectId, userId: user.id });
      logger.info('project_member_added', { projectId, memberId: user.id });
      return { id: user.id, email: user.email, joinedAt: member.joinedAt };
    },
    async listMembers(projectId) {
      const userId = requireUserId();
      const project = await repos.projects.findAccessible(projectId, userId);
      if (!project) throw new NotFoundError('Проєкт не знайдено');
      return repos.projects.listMembers(projectId);
    },
    async progress(projectId) {
      const userId = requireUserId();
      const project = await repos.projects.findAccessible(projectId, userId);
      if (!project) throw new NotFoundError('Проєкт не знайдено');
      return repos.projects.getProgress(projectId);
    },
  };

  const tags = {
    create: ({ name }) => repos.tags.create({ ownerId: requireUserId(), name }),
    list: () => repos.tags.listByOwner(requireUserId()),
  };

  const tasks = {
    async create(input, idempotencyKey) {
      const userId = requireUserId();
      const project = await repos.projects.findAccessible(input.projectId, userId);
      if (!project) throw new NotFoundError('Проєкт не знайдено');

      const assigneeId = input.assigneeId ?? null;
      if (assigneeId && !(await repos.projects.isMember(input.projectId, assigneeId))) {
        throw new ValidationError('Виконавець має бути учасником проєкту');
      }

      const tagIds = [...new Set(input.tagIds ?? [])].sort();
      const found = await repos.tags.findManyOwned(userId, tagIds);
      if (found.length !== tagIds.length) throw new NotFoundError('Тег не знайдено');

      const task = {
        projectId: input.projectId,
        assigneeId,
        title: input.title.trim(),
        status: 'todo',
        priority: input.priority ?? 2,
        dueAt: input.dueAt ?? null,
      };
      const requestHash = createHash('sha256')
        .update(JSON.stringify({ task, tagIds }))
        .digest('hex');
      const idempotency = idempotencyKey ? { userId, key: idempotencyKey, requestHash } : null;

      const result = await repos.tasks.createWithTags({
        task,
        tagIds,
        idempotency,
        actorId: userId,
      });
      logger.info(result.replayed ? 'task_create_replayed' : 'task_created', {
        taskId: result.task.id,
      });
      return result.task;
    },

    async changeStatus(id, status) {
      const userId = requireUserId();
      const task = await repos.tasks.findAccessible(id, userId);
      if (!task) throw new NotFoundError('Задачу не знайдено');
      if (!STATUS_TRANSITIONS[task.status].includes(status)) {
        throw new ConflictError(
          `Перехід ${task.status} → ${status} недопустимий`,
          'INVALID_STATUS_TRANSITION',
        );
      }
      const updated = await repos.tasks.updateStatus({
        id,
        userId,
        status,
        from: task.status,
      });
      if (!updated) {
        throw new ConflictError(
          'Стан задачі вже змінився; повторіть запит',
          'INVALID_STATUS_TRANSITION',
        );
      }
      logger.info('task_status_changed', { taskId: id, from: task.status, to: status });
      return updated;
    },

    list: (filter) => repos.tasks.list({ userId: requireUserId(), ...filter }),
  };

  return { auth, projects, tags, tasks };
}
