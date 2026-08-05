import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../shared/errors.js';

/**
 * Mounted after every router: if we got here, nothing matched.
 *
 * It hands an AppError to `next` rather than responding itself, so that unmatched routes produce
 * exactly the same error envelope as everything else. One formatter, one shape.
 */
export function notFound(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', `Cannot ${req.method} ${req.path}`));
}
