/**
 * The one place this UI talks to the API.
 *
 * Empty base URL by default: requests go to the Vite dev server, which proxies them to :4000, so
 * everything is same-origin in development. Set VITE_API_URL to point at a deployed API instead.
 */
const BASE_URL = import.meta.env.VITE_API_URL ?? '';

/** Mirrors the server's error envelope: { error: { code, message, details? } } — see docs/API.md. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Array<{ path: string; message: string }>;
  };
}

export class ApiError extends Error {
  // Written out longhand rather than as constructor parameter properties: this project's Vite
  // template sets `erasableSyntaxOnly`, which only permits TypeScript syntax that can be stripped
  // without emitting code. Parameter properties emit assignments, so they are not allowed.
  readonly status: number;
  readonly code: string;
  readonly details?: ApiErrorBody['error']['details'];

  constructor(
    status: number,
    code: string,
    message: string,
    details?: ApiErrorBody['error']['details'],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * The access token lives in a module variable — in memory, nowhere else.
 *
 * Not `localStorage`: anything there is readable by any script that ends up on the page, so one XSS
 * becomes a stolen session. The cost of memory-only is that a page refresh loses it, which is
 * exactly what `/auth/refresh` and the httpOnly cookie are for. That cookie is *not* visible here at
 * all — the browser attaches it, and JavaScript cannot read it.
 */
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/**
 * Exchanges the refresh cookie for a new access token. Returns false when there is no usable
 * session, which is the normal answer on a first visit — not an error worth showing anyone.
 */
export async function refreshSession(): Promise<boolean> {
  try {
    const res = await api<{ accessToken: string }>('/api/v1/auth/refresh', { method: 'POST' });
    setAccessToken(res.accessToken);
    return true;
  } catch {
    setAccessToken(null);
    return false;
  }
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    // Send and accept cookies — that is how the refresh token travels.
    credentials: 'include',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init.headers,
    },
  });

  // An expired access token is recoverable: refresh once and replay the request. `retry` is what
  // makes it *once* — without it a refresh that keeps failing would loop forever.
  if (res.status === 401 && retry && !path.startsWith('/api/v1/auth/')) {
    const body: unknown = await res
      .clone()
      .json()
      .catch(() => null);
    const code = (body as Partial<ApiErrorBody>)?.error?.code;
    if (code === 'TOKEN_EXPIRED' && (await refreshSession())) {
      return api<T>(path, init, false);
    }
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const isJson = res.headers.get('content-type')?.includes('application/json') ?? false;
  const body: unknown = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    // Every 4xx/5xx from our API has the envelope. Anything else (a proxy error, a gateway
    // timeout) does not — so fall back rather than crash on an undefined property.
    const envelope = body as Partial<ApiErrorBody>;
    throw new ApiError(
      res.status,
      envelope.error?.code ?? 'UNKNOWN',
      envelope.error?.message ?? `Request failed with status ${res.status}`,
      envelope.error?.details,
    );
  }

  return body as T;
}
