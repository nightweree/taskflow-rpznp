import { requireUserId } from '../context/index.js';
import { NotFoundError } from '../errors/index.js';
import { logger } from '../logger/index.js';

export function createProjectsService({ repos }) {
  return {
    async create({ name }) {
      return repos.projects.create({ ownerId: requireUserId(), name });
    },
    async list() {
      return repos.projects.listByOwner(requireUserId());
    },
    async remove(id) {
      const project = await repos.projects.findOwned(id, requireUserId());
      if (!project) throw new NotFoundError('Проєкт не знайдено');
      await repos.projects.remove(id);
      logger.info('project_removed', { projectId: id });
    },
  };
}
