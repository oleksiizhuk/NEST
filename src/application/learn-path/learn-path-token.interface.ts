export const LEARN_PATH_TOKEN_SERVICE = 'LEARN_PATH_TOKEN_SERVICE';

export interface LearnPathTokenSubject {
  userId: string;
  name: string;
}

export interface ILearnPathTokenService {
  issue(subject: LearnPathTokenSubject): string;
  // The subject of a valid, unexpired learn-path token, otherwise null.
  // Tokens of any other typ (access, refresh, pm-admin) give null.
  verify(token: string): LearnPathTokenSubject | null;
}
