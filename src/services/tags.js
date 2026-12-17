import { requireUserId } from '../context/index.js';

export function createTagsService({ repos }) {
  return {
    async create({ name }) {
      return repos.tags.create({ ownerId: requireUserId(), name });
    },
    async list() {
      return repos.tags.listByOwner(requireUserId());
    },
  };
}
