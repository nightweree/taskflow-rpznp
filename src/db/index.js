import pg from 'pg';
import { DataSourceUnavailableError } from '../errors/index.js';
import { logger } from '../logger/index.js';

const MAX_ATTEMPTS = 3;

// Помилки, після яких повтор читання безпечний.
const TRANSIENT = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  '57P01', // admin_shutdown
  '08000',
  '08001',
  '08003',
  '08006',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
]);

// Помилки, після яких запис гарантовано не виконано, тож повтор безпечний.
const SAFE_FOR_WRITE = new Set(['40001', '40P01', 'ECONNREFUSED']);

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

export function createDb({ databaseUrl, retryDelayMs = 50 }) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 2000,
  });
  pool.on('error', (error) => logger.error('db_pool_error', { reason: error.message }));

  async function withRetry(label, retryable, operation) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        const code = error.code ?? error.errno;
        if (!TRANSIENT.has(code)) throw error;
        logger.warn('db_transient_error', { label, attempt, code, reason: error.message });
        if (!retryable.has(code) || attempt >= MAX_ATTEMPTS) throw new DataSourceUnavailableError();
        await sleep(retryDelayMs * attempt);
      }
    }
  }

  return {
    // Читання: повторюється на будь-якій transient-помилці.
    read: (text, params) => withRetry('read', TRANSIENT, () => pool.query(text, params)),

    // Одиночний запис: повторюється лише коли запис точно не відбувся.
    write: (text, params) => withRetry('write', SAFE_FOR_WRITE, () => pool.query(text, params)),

    // Транзакція: повтор лише після rollback через 40001/40P01 або коли з'єднання не встановлено.
    transaction: (work) =>
      withRetry('transaction', SAFE_FOR_WRITE, async () => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await work({ query: (text, params) => client.query(text, params) });
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {});
          throw error;
        } finally {
          client.release();
        }
      }),

    close: () => pool.end(),
  };
}
