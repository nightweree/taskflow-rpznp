import pg from 'pg';
import { createDb as createResilientDb } from '@taskflow/db-resilient';
import { DataSourceUnavailableError } from '../errors/index.js';
import { logger } from '../logger/index.js';

// Адаптер: збирає ресурси застосунку й передає їх бібліотеці через DI (ADR 0009).
export function createDb({
  databaseUrl,
  retryDelayMs,
  pool = new pg.Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 2000 }),
}) {
  return createResilientDb({
    pool,
    logger,
    retryDelayMs,
    createUnavailableError: () => new DataSourceUnavailableError(),
  });
}
