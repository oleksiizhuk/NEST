import { Inject, Injectable } from '@nestjs/common';
import { CCDVF_GENERATOR, ICcdvfGenerator } from '../ccdvf-generator.interface';
import {
  CCDVF_QUESTION_REPOSITORY,
  ICcdvfQuestionRepository,
} from '@domain/ccdvf/ccdvf-question.repository.interface';

@Injectable()
export class GenerateCcdvfQuestionsUseCase {
  constructor(
    @Inject(CCDVF_GENERATOR) private readonly generator: ICcdvfGenerator,
    @Inject(CCDVF_QUESTION_REPOSITORY)
    private readonly questions: ICcdvfQuestionRepository,
  ) {}
  async execute(now = new Date()) {
    const generated = await this.generator.generate(now);
    return {
      generated: generated.length,
      inserted: await this.questions.insertMany(generated),
    };
  }
}
