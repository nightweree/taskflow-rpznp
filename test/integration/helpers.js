import pg from 'pg';
import { buildApp } from '../../src/app.js';
import { config } from '../../src/config/index.js';
import { createContainer } from '../../src/container.js';
import { setLogSink } from '../../src/logger/index.js';

export function testDatabaseUrl() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL не задано. Запускайте тести через `npm test`.');
  }
  return url;
}

// Піднімає справжній HTTP-сервер на вільному порту з реальною БД.
export async function startServer({ databaseUrl = testDatabaseUrl() } = {}) {
  setLogSink(() => {});
  const settings = { ...config, dataSource: 'pg', databaseUrl };
  const { services, close } = await createContainer(settings);
  const app = buildApp({ services, config: settings });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = app.server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    async stop() {
      await app.close();
      await close();
    },
  };
}

export function client(baseUrl) {
  let token = null;
  async function call(method, path, { body, headers = {} } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      json: text ? JSON.parse(text) : null,
    };
  }
  return {
    call,
    setToken: (value) => {
      token = value;
    },
    async registerAndLogin(prefix = 'user') {
      const email = `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@taskflow.dev`;
      const password = 'integration-pass-1';
      await call('POST', '/auth/register', { body: { email, password } });
      const login = await call('POST', '/auth/login', { body: { email, password } });
      token = login.json.token;
      return { email, password };
    },
  };
}

export async function withPool(work) {
  const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2 });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}
