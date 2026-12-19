/** Результат запиту: мінімальна підмножина pg.QueryResult, яку бібліотека не змінює. */
export interface QueryResult<Row = Record<string, unknown>> {
  rows: Row[];
  rowCount?: number | null;
}

/** Мінімальний pg-сумісний клієнт (транзакція). */
export interface PoolClientLike {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
  release(): void;
}

/** Мінімальний pg-сумісний пул: достатньо `pg.Pool`. */
export interface PoolLike {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
  connect(): Promise<PoolClientLike>;
  end(): Promise<void>;
  on(event: 'error', handler: (error: Error) => void): unknown;
}

export interface LoggerLike {
  debug?(message: string, fields?: Record<string, unknown>): void;
  info?(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface CreateDbOptions {
  pool: PoolLike;
  logger: LoggerLike;
  /** Фабрика помилки «джерело даних недоступне» (кидається після вичерпання спроб). */
  createUnavailableError: (cause: unknown) => Error;
  /** Базова пауза між спробами, мс; пауза = retryDelayMs × номер спроби. За замовчуванням 50. */
  retryDelayMs?: number;
  /** Максимум спроб. За замовчуванням 3. */
  maxAttempts?: number;
}

export interface TransactionContext {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
}

export interface ResilientDb {
  /** Читання: повтор на будь-якій transient-помилці. */
  read(text: string, params?: unknown[]): Promise<QueryResult>;
  /** Одиночний запис: повтор лише 40001, 40P01, ECONNREFUSED (запис точно не виконано). */
  write(text: string, params?: unknown[]): Promise<QueryResult>;
  /** Транзакція: BEGIN/COMMIT/ROLLBACK, повтор за правилами запису. */
  transaction<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function createDb(options: CreateDbOptions): ResilientDb;
