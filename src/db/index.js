import pg from 'pg';
import { createDb as createResilientDb } from '@taskflow/db-resilient';
import { DataSourceUnavailableError } from '../errors/index.js';
import { logger } from '../logger/index.js';

// Адаптер застосунку: збирає pg-пул, логер і фабрику помилки та передає їх бібліотеці через DI.
// Логіка ретраїв, транзакцій і класифікації помилок живе в @taskflow/db-resilient.
export function createDb({
  databaseUrl,
  retryDelayMs,
  pool = new pg.Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 2000 }),
}) {
  const resilient = createResilientDb({
    pool,
    logger,
    retryDelayMs,
    createUnavailableError: () => new DataSourceUnavailableError(),
  });

  return {
    ...resilient,
    async ping() {
      logger.debug('db_query_started', { op: 'ping' });
      try {
        const result = await pool.query('SELECT now() AS now');
        logger.debug('db_query_result', {
          op: 'ping',
          command: result.command,
          rowCount: result.rowCount,
        });
        logger.info('db_connected', { serverTime: result.rows[0].now });
      } catch (error) {
        logger.warn('db_query_failed', {
          op: 'ping',
          code: error.code ?? error.errno,
          reason: error.message,
        });
        throw error;
      }
    },
  };
}
