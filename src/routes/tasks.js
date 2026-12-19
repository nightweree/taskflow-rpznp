import { authenticate } from './authenticate.js';

const uuid = { type: 'string', format: 'uuid' };

const createBody = {
  type: 'object',
  required: ['projectId', 'title'],
  additionalProperties: false,
  properties: {
    projectId: uuid,
    assigneeId: uuid,
    title: { type: 'string', minLength: 1, maxLength: 200 },
    priority: { type: 'integer', enum: [1, 2, 3] },
    dueAt: { type: 'string', format: 'date-time' },
    tagIds: { type: 'array', items: uuid, maxItems: 20 },
  },
};

export default async function taskRoutes(app) {
  app.addHook('preHandler', authenticate);

  app.post(
    '/tasks',
    {
      schema: {
        body: createBody,
        headers: {
          type: 'object',
          properties: { 'idempotency-key': { type: 'string', minLength: 8, maxLength: 128 } },
        },
      },
    },
    async (request, reply) => {
      const task = await app.services.tasks.create(
        request.body,
        request.headers['idempotency-key'],
      );
      return reply.status(201).send(task);
    },
  );

  app.patch(
    '/tasks/:id/status',
    {
      schema: {
        params: { type: 'object', required: ['id'], properties: { id: uuid } },
        body: {
          type: 'object',
          required: ['status'],
          additionalProperties: false,
          properties: {
            status: {
              type: 'string',
              enum: ['todo', 'in_progress', 'review', 'done', 'cancelled'],
            },
          },
        },
      },
    },
    async (request) => app.services.tasks.changeStatus(request.params.id, request.body.status),
  );

  app.get(
    '/tasks',
    {
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            projectId: uuid,
            tagId: uuid,
            status: {
              type: 'string',
              enum: ['todo', 'in_progress', 'review', 'done', 'cancelled'],
            },
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
    async (request) => app.services.tasks.list(request.query),
  );
}
