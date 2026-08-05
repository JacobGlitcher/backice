/**
 * Errors carry their own HTTP meaning. A service throws; the error middleware is the only place
 * that turns a throw into a response. That is why a service never imports `res`.
 *
 * - `status` — the HTTP status the error handler will use.
 * - `code`   — a stable string clients branch on. Part of the API contract (docs/API.md).
 * - `message`— safe to show a user. Anything sensitive goes to the logger instead.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    // `new.target` is the class actually constructed, so subclasses get their own name for free.
    this.name = new.target.name;
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Invalid request', details?: unknown) {
    super(400, 'VALIDATION_ERROR', message, details);
  }
}

/** 401 — "who are you?". The client should authenticate (or refresh) and retry. */
export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', code = 'UNAUTHORIZED') {
    super(401, code, message);
  }
}

/** 403 — "I know who you are, and no". Authenticating again will not help. */
export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to do that') {
    super(403, 'FORBIDDEN', message);
  }
}

export class NotFoundError extends AppError {
  constructor(what = 'Resource') {
    super(404, 'NOT_FOUND', `${what} not found`);
  }
}

/** 409 — the request conflicts with current state: duplicate email, already applied, wrong state. */
export class ConflictError extends AppError {
  constructor(code: string, message: string) {
    super(409, code, message);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable') {
    super(503, 'SERVICE_UNAVAILABLE', message);
  }
}
