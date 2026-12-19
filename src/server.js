import { buildApp } from './app.js';
import { config } from './config/index.js';
import { runWithContext } from './context/index.js';
import { createContainer } from './container.js';
import { logger } from './logger/index.js';

await runWithContext({ processId: 'startup' }, async () => {
  let app;
  let close = async () => {};
  try {
    const container = await createContainer(config);
    close = container.close;
    app = buildApp({ services: container.services, config });

    const shutdown = async () => {
      await app.close();
      await close();
      // Не викликаємо process.exit(): звичайний вихід дає Node дописати --cpu-prof на диск.
      process.exitCode = 0;
      if (process.connected) process.disconnect();
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.on('message', (message) => {
      if (message === 'shutdown') void shutdown();
    });

    await app.listen({ port: config.port, host: config.host });
    logger.info('server_started', { port: config.port, dataSource: config.dataSource });
  } catch (error) {
    logger.error('server_start_failed', { reason: error.message });
    if (app) await app.close().catch(() => {});
    await close().catch(() => {});
    process.exitCode = 1;
  }
});
