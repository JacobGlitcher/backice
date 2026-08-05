import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { rateLimit } from 'express-rate-limit';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFound } from './middleware/not-found.js';
import { healthRouter } from './modules/health/health.routes.js';
import { apiRouter } from './routes.js';

/**
 * Builds the Express app. Deliberately does NOT call `listen()`.
 *
 * LEARNING: an app is a request handler; a server is a thing bound to a port. Keeping them apart
 * means Supertest can drive this object in-process — no port to pick, no race between "server
 * started" and "test ran", no cleanup. `index.ts` is the only file that opens a socket.
 */
export const app = express();

// Don't advertise the framework. Free information for an attacker fingerprinting the stack.
app.disable('x-powered-by');

// ─── Middleware order is not cosmetic. See docs/ARCHITECTURE.md. ──────────────────────────────

// 1. Security headers first, so they are present even on responses produced by later middleware.
app.use(helmet());

// 2. CORS *before* anything that can reject. A browser preflight is an OPTIONS request carrying no
//    Authorization header — if auth ran first it would 401 the preflight, the real request would
//    never fire, and the browser would report a CORS error for what is actually an auth bug.
app.use(
  cors({
    origin: env.CORS_ORIGINS,
    credentials: true, // required for the refresh-token cookie to cross origins
  }),
);

// 3. Body parsing, with a size limit — an unbounded JSON body is a free denial of service.
app.use(express.json({ limit: '100kb' }));

// 4. Cookies, for the refresh token.
app.use(cookieParser());

// 5. Request logging. Assigns `req.id` and attaches `req.log`, so everything downstream —
//    including the error handler — logs with the same request id. Mounted before the router so
//    that errors thrown in handlers are still logged with their request context.
app.use(pinoHttp({ logger }));

// 6. Rate limiting: reject cheaply, before a request reaches the database. This is the broad
//    per-IP ceiling; the auth routes add a much stricter one keyed on IP *and* email.
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7', // RateLimit-* headers, and Retry-After on a 429
    legacyHeaders: false,
    // The whole test suite is one client hammering one address, so this global ceiling would start
    // failing tests as the suite grows — a limit that makes green turn red for the wrong reason.
    // The strict auth limiter stays on in tests, because *that* one is worth asserting.
    skip: () => env.NODE_ENV === 'test',
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
  }),
);

// 7. Routes. Health sits outside /api/v1 — it is infrastructure, not part of the versioned API.
app.use('/health', healthRouter);
app.use('/api/v1', apiRouter);

// 8. Nothing matched.
app.use(notFound);

// 9. The only place an error becomes a response. Must be last, must take four arguments.
app.use(errorHandler);
