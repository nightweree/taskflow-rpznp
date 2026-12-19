import Fastify from 'fastify';
import healthRoutes from './routes/health.js';
import versionRoutes from './routes/version.js';

export function buildApp(options = {}) {
  const app = Fastify(options);
  app.register(healthRoutes);
  app.register(versionRoutes);
  return app;
}
