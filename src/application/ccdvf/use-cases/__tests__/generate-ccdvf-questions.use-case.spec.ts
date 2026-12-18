import { GenerateCcdvfQuestionsUseCase } from '../generate-ccdvf-questions.use-case';
import { ICcdvfGenerator } from '../../ccdvf-generator.interface';
import { ICcdvfQuestionRepository } from '@domain/ccdvf/ccdvf-question.repository.interface';

describe('GenerateCcdvfQuestionsUseCase', () => {
  const now = new Date('2026-12-18T15:30:00Z');
  const setup = (lastRunAt: Date | null) => {
    const generator: ICcdvfGenerator = {
      generate: jest.fn().mockResolvedValue([]),
    };
    const repo: ICcdvfQuestionRepository = {
      sample: jest.fn(),
      findByIds: jest.fn(),
      insertMany: jest.fn().mockResolvedValue(0),
      claimGeneration: jest.fn().mockResolvedValue(lastRunAt),
    };
    return {
      generator,
      repo,
      useCase: new GenerateCcdvfQuestionsUseCase(generator, repo),
    };
  };

  it('generates when the hourly slot is free', async () => {
    const { generator, useCase } = setup(null);
    await expect(useCase.execute(now)).resolves.toMatchObject({
      status: 'generated',
    });
    expect(generator.generate).toHaveBeenCalledWith(now);
  });

  it('does not call the model within an hour of the last run', async () => {
    const { generator, useCase } = setup(new Date('2026-12-18T15:00:00Z'));
    await expect(useCase.execute(now)).resolves.toEqual({
      status: 'too-soon',
      nextAllowedAt: new Date('2026-12-18T16:00:00Z'),
    });
    expect(generator.generate).not.toHaveBeenCalled();
  });
});
