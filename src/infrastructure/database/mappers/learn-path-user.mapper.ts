import { LearnPathUser } from '@domain/learn-path/learn-path-user.entity';
import { LearnPathUserDocument } from '@infrastructure/database/schemas/learn-path-user.schema';

export class LearnPathUserMapper {
  static toDomain(doc: LearnPathUserDocument): LearnPathUser {
    return new LearnPathUser(
      String(doc._id),
      doc.name,
      doc.nameKey,
      doc.passwordHash,
      doc.failedLogins ?? 0,
      doc.lockedUntil ?? null,
    );
  }
}
