import { Inject, Injectable } from '@nestjs/common';
import {
  CCDVF_DOMAINS,
  CcdvfDomain,
} from '@domain/ccdvf/ccdvf-question.entity';
import {
  CCDVF_QUESTION_REPOSITORY,
  ICcdvfQuestionRepository,
} from '@domain/ccdvf/ccdvf-question.repository.interface';

@Injectable()
export class GetCcdvfQuestionsUseCase {
  constructor(
    @Inject(CCDVF_QUESTION_REPOSITORY)
    private readonly questions: ICcdvfQuestionRepository,
  ) {}
  execute(domains: string[], limit: number) {
    const valid = domains.filter((domain): domain is CcdvfDomain =>
      CCDVF_DOMAINS.includes(domain as CcdvfDomain),
    );
    return this.questions
      .sample(
        valid.length ? valid : [...CCDVF_DOMAINS],
        Math.min(Math.max(limit, 1), 70),
      )
      .then((items) => items.map((item) => item.toPublic()));
  }
}
