const credentials = {
  type: 'object',
  required: ['email', 'password'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', format: 'email', maxLength: 254 },
    password: { type: 'string', minLength: 8, maxLength: 128 },
  },
};

export default async function authRoutes(app) {
  app.post('/auth/register', { schema: { body: credentials } }, async (request, reply) => {
    const user = await app.services.auth.register(request.body);
    return reply.status(201).send(user);
  });

  app.post('/auth/login', { schema: { body: credentials } }, async (request) => {
    const user = await app.services.auth.login(request.body);
    return { token: app.jwt.sign({ sub: user.id }, { expiresIn: '1h' }) };
  });
}
