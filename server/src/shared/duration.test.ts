import { describe, expect, it } from 'vitest';
import { parseDuration } from './duration.js';

describe('parseDuration', () => {
  it('converts each unit to milliseconds', () => {
    expect(parseDuration('30s')).toBe(30_000);
    expect(parseDuration('15m')).toBe(900_000);
    expect(parseDuration('2h')).toBe(7_200_000);
    expect(parseDuration('30d')).toBe(2_592_000_000);
  });

  it('throws rather than returning NaN for a malformed value', () => {
    // The failure mode this exists to prevent: "15min" quietly becoming NaN, then a cookie with
    // `maxAge: NaN` and an `expires_at` of Invalid Date, discovered weeks later.
    expect(() => parseDuration('15min')).toThrow(/Invalid duration/);
    expect(() => parseDuration('m15')).toThrow(/Invalid duration/);
    expect(() => parseDuration('')).toThrow(/Invalid duration/);
    expect(() => parseDuration('15w')).toThrow(/Invalid duration/);
  });
});
