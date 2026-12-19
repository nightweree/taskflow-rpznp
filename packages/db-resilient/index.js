// @taskflow/db-resilient: ретраї й класифікація помилок поверх будь-якого pg-сумісного пулу.
// Бібліотека не імпортує pg, логер чи помилки застосунку: усе передається ззовні (DI).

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
const sqlPreview = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 160);

export function createDb({
  pool,
  logger,
  createUnavailableError,
  retryDelayMs = 50,
  maxAttempts = 3,
}) {
  if (!pool || !logger || !createUnavailableError) {
    throw new TypeError('db-resilient: потрібні pool, logger і createUnavailableError (DI)');
  }
  pool.on('error', (error) => logger.error('db_pool_error', { reason: error.message }));

  async function loggedQuery(op, run) {
    logger.debug?.('db_query_started', { op });
    try {
      const result = await run();
      logger.debug?.('db_query_result', {
        op,
        command: result.command,
        rowCount: result.rowCount,
      });
      return result;
    } catch (error) {
      logger.warn('db_query_failed', {
        op,
        code: error.code ?? error.errno,
        reason: error.message,
      });
      throw error;
    }
  }

  async function withRetry(label, retryable, operation) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        const code = error.code ?? error.errno;
        if (!TRANSIENT.has(code)) throw error;
        logger.warn('db_transient_error', { label, attempt, code, reason: error.message });
        if (!retryable.has(code) || attempt >= maxAttempts) throw createUnavailableError(error);
        await sleep(retryDelayMs * attempt);
      }
    }
  }

  return {
    // Читання: повторюється на будь-якій transient-помилці.
    read: (text, params) =>
      withRetry('read', TRANSIENT, () =>
        loggedQuery(`read: ${sqlPreview(text)}`, () => pool.query(text, params)),
      ),

    // Одиночний запис: повторюється лише коли запис точно не відбувся.
    write: (text, params) =>
      withRetry('write', SAFE_FOR_WRITE, () =>
        loggedQuery(`write: ${sqlPreview(text)}`, () => pool.query(text, params)),
      ),

    // Транзакція: повтор лише після rollback через 40001/40P01 або коли з'єднання не встановлено.
    transaction: (work) =>
      withRetry('transaction', SAFE_FOR_WRITE, async () => {
        const client = await pool.connect();
        logger.debug?.('db_transaction_started');
        try {
          await client.query('BEGIN');
          const result = await work({
            query: (text, params) =>
              loggedQuery(`transaction: ${sqlPreview(text)}`, () => client.query(text, params)),
          });
          await client.query('COMMIT');
          logger.debug?.('db_transaction_committed');
          return result;
        } catch (error) {
          logger.warn('db_transaction_failed', {
            code: error.code ?? error.errno,
            reason: error.message,
          });
          await client.query('ROLLBACK').catch(() => {});
          throw error;
        } finally {
          client.release();
        }
      }),

    close: () => pool.end(),
  };
}
