import { LearnPathPublicUser } from '@domain/learn-path/learn-path-user.entity';

export interface LearnPathAuthResult {
  token: string;
  user: LearnPathPublicUser;
}
