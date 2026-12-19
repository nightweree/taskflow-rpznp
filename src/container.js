import { createDb } from './db/index.js';
import { createMemoryRepositories } from './repositories/memory/index.js';
import { createPgRepositories } from './repositories/pg/index.js';
import { createServices } from './services/index.js';

// Composition root: єдине місце, де вибирається джерело даних і збираються залежності.
export async function createContainer(config) {
  if (config.dataSource === 'memory') {
    const repos = createMemoryRepositories();
    return { services: createServices({ repos }), close: async () => {} };
  }
  if (config.dataSource === 'pg') {
    const db = createDb({ databaseUrl: config.databaseUrl });
    try {
      await db.ping();
      const repos = createPgRepositories(db);
      return { services: createServices({ repos }), close: () => db.close() };
    } catch (error) {
      await db.close().catch(() => {});
      throw error;
    }
  }
  throw new Error(`Невідоме джерело даних: ${config.dataSource}`);
}
