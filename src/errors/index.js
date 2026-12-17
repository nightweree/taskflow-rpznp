export class AppError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
  }
}

export class ValidationError extends AppError {
  constructor(message, details) {
    super('VALIDATION', message, 400);
    this.details = details;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Потрібна автентифікація') {
    super('UNAUTHORIZED', message, 401);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Не знайдено') {
    super('NOT_FOUND', message, 404);
  }
}

export class ConflictError extends AppError {
  constructor(message, code = 'CONFLICT') {
    super(code, message, 409);
  }
}

export class DataSourceUnavailableError extends AppError {
  constructor(message = 'Джерело даних тимчасово недоступне') {
    super('DATA_SOURCE_UNAVAILABLE', message, 503);
  }
}
