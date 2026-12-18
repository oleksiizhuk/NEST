import { CcdvfDomain, CcdvfQuestion } from './ccdvf-question.entity';

export const CCDVF_QUESTION_REPOSITORY = 'CCDVF_QUESTION_REPOSITORY';

export interface ICcdvfQuestionRepository {
  sample(domains: CcdvfDomain[], limit: number): Promise<CcdvfQuestion[]>;
  findByIds(ids: string[]): Promise<CcdvfQuestion[]>;
  insertMany(questions: CcdvfQuestion[]): Promise<number>;
}
