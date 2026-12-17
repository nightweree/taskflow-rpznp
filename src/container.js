import { createMemoryRepositories } from './repositories/memory/index.js';
import { createServices } from './services/index.js';

// Composition root: єдине місце, де вибирається джерело даних і збираються залежності.
export async function createContainer(config) {
  if (config.dataSource === 'memory') {
    const repos = createMemoryRepositories();
    return { services: createServices({ repos }), close: async () => {} };
  }
  throw new Error(`Невідоме джерело даних: ${config.dataSource}`);
}
