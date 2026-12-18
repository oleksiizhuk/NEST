import { CcdvfDomain, CcdvfQuestion } from './ccdvf-question.entity';

export const CCDVF_QUESTION_REPOSITORY = 'CCDVF_QUESTION_REPOSITORY';

export interface ICcdvfQuestionRepository {
  sample(domains: CcdvfDomain[], limit: number): Promise<CcdvfQuestion[]>;
  findByIds(ids: string[]): Promise<CcdvfQuestion[]>;
  insertMany(questions: CcdvfQuestion[]): Promise<number>;
  /**
   * Atomically takes the generation slot when the last run is older than
   * `minIntervalMs`. Returns null when taken, otherwise the last run time.
   */
  claimGeneration(now: Date, minIntervalMs: number): Promise<Date | null>;
}
