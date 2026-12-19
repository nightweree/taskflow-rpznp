import { createHash } from 'node:crypto';
import { requireUserId } from '../context/index.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors/index.js';
import { logger } from '../logger/index.js';

export const STATUS_TRANSITIONS = {
  todo: ['in_progress', 'cancelled'],
  in_progress: ['review', 'cancelled'],
  review: ['done', 'in_progress', 'cancelled'],
  done: [],
  cancelled: [],
};

export function createTasksService({ repos }) {
  return {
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

    async list(filter) {
      return repos.tasks.list({ userId: requireUserId(), ...filter });
    },
  };
}
