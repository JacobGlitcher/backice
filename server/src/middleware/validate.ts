import type { Request, RequestHandler } from 'express';
import type { ZodType } from 'zod';

/** Express's own defaults, borrowed rather than re-imported from `express-serve-static-core`. */
type DefaultParams = Request['params'];
type DefaultQuery = Request['query'];

interface ValidationSchemas<P, B, Q> {
  body?: ZodType<B>;
  params?: ZodType<P>;
  query?: ZodType<Q>;
}

/**
 * Validate at the edge, once. Everything downstream receives data that is already the right shape,
 * so a service never re-parses raw request input.
 *
 * On failure it throws a ZodError, which the error handler turns into a 400 with field-level
 * `details`. There is no try/catch here on purpose — throwing is the signal.
 *
 * LEARNING: the generics are what make this worth having. `validate` infers its parameter, body and
 * query types from the schemas it is handed and returns a `RequestHandler` carrying them, so the
 * route below sees `req.query.page` as a `number`. Without them this returned Express's defaults —
 * `page` typed `string | string[] | ParsedQs | undefined` — and every handler needed a cast, which
 * would then happily survive the schema changing underneath it.
 *
 * The generics belong on the *route method*, not on the handler's parameter annotation; Express
 * resolves the handler type from the call site.
 *
 *   router.get<{ id: string }, unknown, unknown, ListQuery>(
 *     '/:id', validate({ params: idParams, query: listQuery }), (req, res) => { … },
 *   );
 */
export function validate<
  // Express 5 params can be `string[]` for wildcard segments, so the constraint is its own
  // dictionary type rather than a tidier `Record<string, string>`.
  P extends DefaultParams = DefaultParams,
  B = unknown,
  Q = DefaultQuery,
>(schemas: ValidationSchemas<P, B, Q>): RequestHandler<P, unknown, B, Q> {
  return (req, _res, next) => {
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
