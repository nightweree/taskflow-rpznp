import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { UnauthorizedError } from '../errors/index.js';

const storage = new AsyncLocalStorage();

export function runWithContext(initial, fn) {
  const store = { processId: randomUUID(), userId: null };
  if (initial?.processId) store.processId = initial.processId;
  return storage.run(store, fn);
}

export function getContext() {
  return storage.getStore() ?? { processId: 'system', userId: null };
}

export function setUser(userId) {
  const store = storage.getStore();
  if (store) store.userId = userId;
}

export function requireUserId() {
  const { userId } = getContext();
  if (!userId) throw new UnauthorizedError();
  return userId;
}
