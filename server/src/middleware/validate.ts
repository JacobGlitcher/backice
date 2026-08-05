import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';

interface ValidationSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

/**
 * Validate at the edge, once. Everything downstream receives data that is already the right shape,
 * so a service never re-parses raw request input.
 *
 * On failure it throws a ZodError, which the error handler turns into a 400 with field-level
 * `details`. There is no try/catch here on purpose — throwing is the signal.
 *
 * Usage, with the types flowing through to the handler:
 *
 *   router.post('/', validate({ body: createTaskSchema }), (req: Request<never, unknown, CreateTaskInput>, res) => { … })
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (schemas.body) {
      req.body = schemas.body.parse(req.body);
    }

    if (schemas.params) {
      // `req.params` is a plain object the router owns; mutate in place so the router keeps its
      // reference, rather than replacing it.
      Object.assign(req.params, schemas.params.parse(req.params));
    }

    if (schemas.query) {
      // LEARNING: in Express 5 `req.query` is a lazy getter on the prototype with no setter, so
      // `req.query = parsed` throws. Defining an own property shadows the getter — this is the
      // supported way to hand back coerced query values (`?page=2` is the string "2" until Zod
      // coerces it to a number).
      Object.defineProperty(req, 'query', {
        value: schemas.query.parse(req.query),
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }

    next();
  };
}
