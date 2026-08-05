import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError, ConflictError, NotFoundError } from '../shared/errors.js';
import { errorHandler } from './error-handler.js';

/**
 * The error handler is the only place an error becomes a response, which makes it the only place the
 * API's error contract is actually decided. These are unit tests: no HTTP, no database — a fake
 * `res` that records what it was told to do.
 */

function fakeResponse() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

/** No `req.log`, so the handler falls back to the module logger — which is what happens in a crash. */
const req = {} as Request;
const next = vi.fn() as unknown as NextFunction;

function handle(err: unknown) {
  const res = fakeResponse();
  errorHandler(err, req, res as unknown as Response, next);
  return res;
}

describe('AppError', () => {
  it('uses the error’s own status and code', () => {
    const res = handle(new NotFoundError('Project'));

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Project not found' } });
  });

  it('passes a conflict code through unchanged, because clients branch on it', () => {
    const res = handle(new ConflictError('PROJECT_KEY_TAKEN', 'Already exists'));

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ error: { code: 'PROJECT_KEY_TAKEN' } });
  });

  it('omits details entirely when there are none', () => {
    const res = handle(new AppError(418, 'TEAPOT', 'No coffee'));

    expect(res.body).toEqual({ error: { code: 'TEAPOT', message: 'No coffee' } });
    expect(Object.keys((res.body as { error: object }).error)).not.toContain('details');
  });
});

describe('ZodError', () => {
  it('maps each issue to a path the client can attach to a field', () => {
    const schema = z.object({ email: z.email(), name: z.string().min(1) });
    const parsed = schema.safeParse({ email: 'nope', name: '' });

    const res = handle(parsed.error);

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    const details = (res.body as { error: { details: { path: string }[] } }).error.details;
    expect(details.map((d) => d.path).sort()).toEqual(['email', 'name']);
  });

  it('names the offending key for a .strict() rejection', () => {
    // Zod reports `unrecognized_keys` against the *object*, so `issue.path` is empty at the top
    // level and the key is in `issue.keys`. Without special-casing it, `details[0].path` is "" and
    // a form has nothing to attach the message to.
    const schema = z.object({ name: z.string() }).strict();
    const parsed = schema.safeParse({ name: 'ok', role: 'admin' });

    const res = handle(parsed.error);

    expect(res.body).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        details: [{ path: 'role', message: 'Unrecognized field: role' }],
      },
    });
  });

  it('nests the key under its parent path when the object is not the root', () => {
    const schema = z.object({ profile: z.object({ name: z.string() }).strict() });
    const parsed = schema.safeParse({ profile: { name: 'ok', nickname: 'x' } });

    const res = handle(parsed.error);

    expect(res.body).toMatchObject({
      error: { details: [{ path: 'profile.nickname' }] },
    });
  });
});

describe('anything else', () => {
  it('becomes a generic 500 that leaks nothing about the internals', () => {
    const res = handle(new Error('relation "users" does not exist'));

    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({
      error: { code: 'INTERNAL', message: 'Internal server error' },
    });
  });

  it('includes the message outside production, because local debugging needs it', () => {
    // NODE_ENV is 'test' here, so details are present. In production this branch is skipped — an
    // error message can carry table names, file paths, or fragments of a query.
    const res = handle(new Error('something specific'));

    expect(res.body).toMatchObject({ error: { details: 'something specific' } });
  });

  it('survives a thrown non-Error', () => {
    const res = handle('just a string');

    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({ error: { code: 'INTERNAL' } });
  });
});
