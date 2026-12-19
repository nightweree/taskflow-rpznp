import { requireUserId } from '../context/index.js';
import { NotFoundError } from '../errors/index.js';
import { logger } from '../logger/index.js';

export function createProjectsService({ repos }) {
  return {
    async create({ name }) {
      return repos.projects.create({ ownerId: requireUserId(), name });
    },
    async list() {
      return repos.projects.listForUser(requireUserId());
    },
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
}
