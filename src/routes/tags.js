import { authenticate } from './authenticate.js';

export default async function tagRoutes(app) {
  app.addHook('preHandler', authenticate);

  app.post(
    '/tags',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          additionalProperties: false,
          properties: { name: { type: 'string', minLength: 1, maxLength: 40 } },
        },
      },
    },
    async (request, reply) => {
      const tag = await app.services.tags.create(request.body);
      return reply.status(201).send(tag);
    },
  );

  app.get('/tags', async () => app.services.tags.list());
}
