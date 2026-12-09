import { LearnPathUser } from '@domain/learn-path/learn-path-user.entity';

describe('LearnPathUser.normalizeName', () => {
  it('trims, collapses spaces and lowercases the key', () => {
    expect(LearnPathUser.normalizeName('  Oleh   Z  ')).toEqual({
      name: 'Oleh Z',
      key: 'oleh z',
    });
  });

  it('accepts Cyrillic names, digits and _ - .', () => {
    expect(LearnPathUser.normalizeName('Олег_2-й.')).toEqual({
      name: 'Олег_2-й.',
      key: 'олег_2-й.',
    });
  });

  it.each([
    'a',
    ' b ',
    'x'.repeat(33),
    'bad@name',
    '<script>',
    '',
    'tab\u0000',
  ])('rejects %p', (raw) =>
    expect(LearnPathUser.normalizeName(raw)).toBeNull(),
  );

  it('counts characters, not UTF-16 units, for the 32 limit', () => {
    expect(LearnPathUser.normalizeName('ж'.repeat(32))).not.toBeNull();
  });
});

describe('LearnPathUser.isLocked', () => {
  const now = new Date('2026-12-09T10:00:00Z');
  const user = (lockedUntil: Date | null) =>
    new LearnPathUser('1', 'A', 'a', 'h', 0, lockedUntil);

  it('is locked only until lockedUntil', () => {
    expect(user(null).isLocked(now)).toBe(false);
    expect(user(new Date(now.getTime() + 1000)).isLocked(now)).toBe(true);
    expect(user(new Date(now.getTime() - 1000)).isLocked(now)).toBe(false);
  });

  it('never exposes the password hash', () => {
    expect(user(null).toPublic()).toEqual({ id: '1', name: 'A' });
  });
});
