import { buildApp } from './app.js';
import { config } from './config/index.js';
import { runWithContext } from './context/index.js';
import { createContainer } from './container.js';
import { logger } from './logger/index.js';

await runWithContext({ processId: 'startup' }, async () => {
  const { services, close } = await createContainer(config);
  const app = buildApp({ services, config });

  const shutdown = async () => {
    await app.close();
    await close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  try {
    await app.listen({ port: config.port, host: config.host });
    logger.info('server_started', { port: config.port, dataSource: config.dataSource });
  } catch (error) {
    logger.error('server_start_failed', { reason: error.message });
    process.exit(1);
  }
});
