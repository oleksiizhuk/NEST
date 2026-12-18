import { CcdvfQuestion } from '@domain/ccdvf/ccdvf-question.entity';

export const CCDVF_GENERATOR = 'CCDVF_GENERATOR';
export interface ICcdvfGenerator {
  generate(now: Date): Promise<CcdvfQuestion[]>;
}
