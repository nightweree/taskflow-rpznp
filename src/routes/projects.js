import { authenticate } from './authenticate.js';

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
};

export default async function projectRoutes(app) {
  app.addHook('preHandler', authenticate);

  app.post(
    '/projects',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          additionalProperties: false,
          properties: { name: { type: 'string', minLength: 1, maxLength: 120 } },
        },
      },
    },
    async (request, reply) => {
      const project = await app.services.projects.create(request.body);
      return reply.status(201).send(project);
    },
  );

  app.get('/projects', async () => app.services.projects.list());

  app.delete('/projects/:id', { schema: { params: idParams } }, async (request, reply) => {
    await app.services.projects.remove(request.params.id);
    return reply.status(204).send();
  });
}
