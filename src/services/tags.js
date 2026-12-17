import { requireUserId } from '../context/index.js';

export function createTagsService({ repos }) {
  return {
    create: ({ name }) => repos.tags.create({ ownerId: requireUserId(), name }),
    list: () => repos.tags.listByOwner(requireUserId()),
  };
}
