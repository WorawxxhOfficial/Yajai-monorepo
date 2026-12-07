/** Every error leaves the API in the contract shape (BRD 9.1). */
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from 'fastify-type-provider-zod';
import { ERROR_INFO, type ApiErrorBody, type ErrorCode } from '@yajai/contract';
import { AppError } from '../errors';

const body = (code: ErrorCode, details: Record<string, unknown> = {}, message = ERROR_INFO[code].message): ApiErrorBody =>
  ({ error: { code, message, details } });

/** Fastify's own 4xx errors (bad JSON, body too large, wrong content type) mapped onto contract codes. */
function codeForStatus(status: number): ErrorCode {
  if (status === 404) return 'NOT_FOUND';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'FORBIDDEN';
  return 'VALIDATION_FAILED';
}

export function errorHandler(err: FastifyError | AppError, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof AppError) {
    return reply.status(err.status).send(body(err.code, err.details, err.message));
  }
  if (hasZodFastifySchemaValidationErrors(err)) {
    const issues = err.validation.map((v) => ({ path: v.instancePath, message: v.message }));
    return reply.status(400).send(body('VALIDATION_FAILED', { context: err.validationContext, issues }));
  }
  if (isResponseSerializationError(err)) {
    req.log.error({ err, route: req.routeOptions.url }, 'response does not match its schema');
    return reply.status(500).send(body('INTERNAL'));
  }
  const status = typeof err.statusCode === 'number' ? err.statusCode : 500;
  if (status >= 400 && status < 500) return reply.status(status).send(body(codeForStatus(status)));
  req.log.error({ err }, 'unhandled error');
  return reply.status(500).send(body('INTERNAL'));
}

export function notFoundHandler(_req: FastifyRequest, reply: FastifyReply) {
  return reply.status(404).send(body('NOT_FOUND'));
}
