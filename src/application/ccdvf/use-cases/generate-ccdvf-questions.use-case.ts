import { Inject, Injectable } from '@nestjs/common';
import { CCDVF_GENERATOR, ICcdvfGenerator } from '../ccdvf-generator.interface';
import {
  CCDVF_QUESTION_REPOSITORY,
  ICcdvfQuestionRepository,
} from '@domain/ccdvf/ccdvf-question.repository.interface';

/** Runs only on the trainer's button (no cron); capped against repeated clicks. */
export const CCDVF_GENERATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type GenerateCcdvfResult =
  | { status: 'generated'; generated: number; inserted: number }
  | { status: 'too-soon'; nextAllowedAt: Date };

@Injectable()
export class GenerateCcdvfQuestionsUseCase {
  constructor(
    @Inject(CCDVF_GENERATOR) private readonly generator: ICcdvfGenerator,
    @Inject(CCDVF_QUESTION_REPOSITORY)
    private readonly questions: ICcdvfQuestionRepository,
  ) {}
  async execute(now = new Date()): Promise<GenerateCcdvfResult> {
    const lastRunAt = await this.questions.claimGeneration(
      now,
      CCDVF_GENERATE_INTERVAL_MS,
    );
    if (lastRunAt)
      return {
        status: 'too-soon',
        nextAllowedAt: new Date(
          lastRunAt.getTime() + CCDVF_GENERATE_INTERVAL_MS,
        ),
      };
    // The slot stays taken when generation fails: a failed call may still be
    // billed, so a retry waits for the next day too.
    const generated = await this.generator.generate(now);
    return {
      status: 'generated',
      generated: generated.length,
      inserted: await this.questions.insertMany(generated),
    };
  }
}
