import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { getContext, runWithContext } from './context/index.js';
import { logger } from './logger/index.js';
import authRoutes from './routes/auth.js';
import { errorHandler, notFoundHandler } from './routes/error-handler.js';
import healthRoutes from './routes/health.js';
import projectRoutes from './routes/projects.js';
import tagRoutes from './routes/tags.js';
import taskRoutes from './routes/tasks.js';
import versionRoutes from './routes/version.js';

const PROCESS_ID_PATTERN = /^[\w-]{8,64}$/;

export function buildApp({ services, config }) {
  const app = Fastify({ logger: false });

  app.decorate('services', services);
  app.register(fastifyJwt, { secret: config.jwtSecret });

  app.addHook('onRequest', (request, reply, done) => {
    const incoming = request.headers['x-process-id'];
    const processId = PROCESS_ID_PATTERN.test(incoming ?? '') ? incoming : undefined;
    runWithContext({ processId }, () => {
      reply.header('x-process-id', getContext().processId);
      done();
    });
  });

  app.addHook('onResponse', (request, reply, done) => {
    logger.info('http_request', {
      method: request.method,
      url: request.url,
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    });
    done();
  });

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  app.register(healthRoutes);
  app.register(versionRoutes);
  app.register(authRoutes);
  app.register(projectRoutes);
  app.register(tagRoutes);
  app.register(taskRoutes);
  return app;
}
