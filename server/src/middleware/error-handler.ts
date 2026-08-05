import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../shared/errors.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/**
 * The single place an error becomes an HTTP response.
 *
 * LEARNING: Express identifies error middleware by *arity* — this function must declare exactly
 * four parameters. Drop `_next` and Express silently treats it as ordinary middleware, your errors
 * fall through to the default handler, and you get an HTML stack trace instead of your JSON shape.
 * That is why `_next` is present and unused.
 *
 * Express 5 forwards rejected promises from async handlers here automatically — no `asyncHandler`.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  // Pino-http attaches a child logger carrying the request id; fall back if it is not mounted.
  const log = req.log ?? logger;

  // Thrown by the `validate` middleware. Mapped to the documented field-level 400.
  if (err instanceof ZodError) {
    log.debug({ err }, 'request failed validation');
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    } satisfies ErrorBody);
    return;
  }

  if (err instanceof AppError) {
    // 4xx is the client's problem and is noise at info level; 5xx needs a human.
    if (err.status >= 500) {
      log.error({ err }, 'request failed');
    } else {
      log.debug({ err, code: err.code }, 'request rejected');
    }

    const body: ErrorBody = { error: { code: err.code, message: err.message } };
    if (err.details !== undefined) {
      body.error.details = err.details;
    }
    res.status(err.status).json(body);
    return;
  }

  // Anything else is a bug. Log everything, tell the client nothing — an error message can leak
  // table names, file paths, or query fragments.
  log.error({ err }, 'unhandled error');
  res.status(500).json({
    error: {
      code: 'INTERNAL',
      message: 'Internal server error',
      // Only outside production, and only to make local debugging bearable.
      ...(env.NODE_ENV === 'production'
        ? {}
        : { details: err instanceof Error ? err.message : String(err) }),
    },
  } satisfies ErrorBody);
}
