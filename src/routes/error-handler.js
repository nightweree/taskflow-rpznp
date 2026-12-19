import { getContext } from '../context/index.js';
import { AppError } from '../errors/index.js';
import { logger } from '../logger/index.js';

function describe(error) {
  if (error instanceof AppError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  if (error.validation) {
    return { status: 400, code: 'VALIDATION', message: error.message };
  }
  if (error.statusCode && error.statusCode < 500) {
    return { status: error.statusCode, code: 'BAD_REQUEST', message: error.message };
  }
  return { status: 500, code: 'INTERNAL', message: 'Внутрішня помилка сервера' };
}

export function errorHandler(error, request, reply) {
  const { status, code, message } = describe(error);
  const fields = { code, status, reason: error.message };
  if (status >= 500) logger.error('request_failed', { ...fields, stack: error.stack });
  else logger.warn('request_failed', fields);
  reply.status(status).send({ error: { code, message, processId: getContext().processId } });
}

export function notFoundHandler(request, reply) {
  reply.status(404).send({
    error: { code: 'NOT_FOUND', message: 'Маршрут не знайдено', processId: getContext().processId },
  });
}
