import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/apiResponse';
import { isProduction } from '../config/environment';

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction) {
  next(new AppError(404, 'Route not found', 'NOT_FOUND'));
}

/** Errors raised by the body parser or the database that are the caller's problem, not a server fault. */
function clientError(err: unknown) {
  const e = err as { type?: string; code?: unknown; name?: string };
  if (e?.type === 'entity.parse.failed') return { status: 400, code: 'BAD_JSON', message: 'The request body is not valid JSON' };
  if (e?.type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'The request body is too large' };
  if (e?.code === 11000) return { status: 409, code: 'DUPLICATE', message: 'This record already exists' };
  if (e?.name === 'CastError') return { status: 400, code: 'BAD_REQUEST', message: 'A value in the request has the wrong format' };
  return null;
}

/** Central error handler. Never leaks stack traces or database internals. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      code: err.code,
      errors: err.details ?? null,
      data: null,
      pagination: null,
      requestId: req.requestId,
    });
  }
  const known = clientError(err);
  if (known) {
    return res.status(known.status).json({ success: false, message: known.message, code: known.code, errors: null, data: null, pagination: null, requestId: req.requestId });
  }
  // eslint-disable-next-line no-console
  console.error(`[${req.requestId}] Unhandled error:`, isProduction ? (err as Error)?.message : err);
  return res.status(500).json({
    success: false,
    message: 'An unexpected error occurred',
    code: 'INTERNAL_ERROR',
    data: null,
    pagination: null,
    requestId: req.requestId,
  });
}
