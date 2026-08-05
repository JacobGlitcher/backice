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

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    // Send and accept cookies — that is how the refresh token travels.
    credentials: 'include',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });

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
