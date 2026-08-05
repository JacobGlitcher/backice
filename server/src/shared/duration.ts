const UNIT_MS = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
} as const;

export const DURATION_PATTERN = /^(\d+)([smhd])$/;

/**
 * Turns `"15m"` into milliseconds.
 *
 * `jsonwebtoken` accepts `"15m"` directly for `expiresIn`, but a cookie's `maxAge` and a
 * `timestamptz` both need a number, so the same env string has to be readable two ways. Fifteen
 * lines here rather than a dependency (`ms`) for one function — and `config/env.ts` validates the
 * format at boot, so an unparseable TTL stops the process instead of silently becoming `NaN`.
 */
export function parseDuration(value: string): number {
  const match = DURATION_PATTERN.exec(value);

  if (!match?.[1] || !match[2]) {
    throw new Error(`Invalid duration "${value}" — expected a number followed by s, m, h or d`);
  }

  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}
