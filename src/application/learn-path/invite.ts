import { createHash, timingSafeEqual } from 'crypto';

// Constant-time: both sides are hashed first, so neither the content nor
// the length of the configured invite leaks through timing.
export function inviteMatches(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
