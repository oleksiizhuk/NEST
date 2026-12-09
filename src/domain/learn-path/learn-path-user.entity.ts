export interface LearnPathPublicUser {
  id: string;
  name: string;
}

export interface LearnPathName {
  // As shown on the board: trimmed, inner whitespace collapsed
  name: string;
  // Uniqueness key: the name lowercased, so "Олег" and "олег" collide
  key: string;
}

export const NAME_MIN = 2;
export const NAME_MAX = 32;
// Unicode letters and digits (Cyrillic names), space, _ - .
const NAME_CHARS = /^[\p{L}\p{N} _.-]+$/u;

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MS = 15 * 60 * 1000;

export class LearnPathUser {
  constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly nameKey: string,
    public readonly passwordHash: string,
    public readonly failedLogins: number,
    public readonly lockedUntil: Date | null,
  ) {}

  // null when the raw name breaks the rules
  static normalizeName(raw: string): LearnPathName | null {
    const name = String(raw ?? '')
      .normalize('NFC')
      .trim()
      .replace(/\s+/g, ' ');
    const length = [...name].length;
    if (length < NAME_MIN || length > NAME_MAX || !NAME_CHARS.test(name))
      return null;
    return { name, key: name.toLowerCase() };
  }

  isLocked(now: Date): boolean {
    return !!this.lockedUntil && this.lockedUntil.getTime() > now.getTime();
  }

  toPublic(): LearnPathPublicUser {
    return { id: this.id, name: this.name };
  }
}
