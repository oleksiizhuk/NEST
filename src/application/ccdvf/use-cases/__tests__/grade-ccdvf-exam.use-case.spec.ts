import { GradeCcdvfExamUseCase } from '../grade-ccdvf-exam.use-case';
import { CcdvfQuestion } from '@domain/ccdvf/ccdvf-question.entity';
import { ICcdvfQuestionRepository } from '@domain/ccdvf/ccdvf-question.repository.interface';

describe('GradeCcdvfExamUseCase', () => {
  it('requires an exact set match for multi-select', async () => {
    const question = new CcdvfQuestion(
      'q1',
      'security',
      'Guardrails',
      'A sufficiently detailed scenario.',
      'Pick two.',
      ['A', 'B', 'C', 'D'].map((id) => ({ id, text: id })),
      ['A', 'C'],
      'Because.',
      '1.1',
      new Date(),
    );
    const repo: ICcdvfQuestionRepository = {
      sample: jest.fn(),
      insertMany: jest.fn(),
      claimGeneration: jest.fn(),
      findByIds: jest.fn().mockResolvedValue([question]),
    };
    const useCase = new GradeCcdvfExamUseCase(repo);
    await expect(
      useCase.execute([{ questionId: 'q1', selectedOptionIds: ['C', 'A'] }]),
    ).resolves.toMatchObject({ correct: 1 });
    await expect(
      useCase.execute([{ questionId: 'q1', selectedOptionIds: ['A'] }]),
    ).resolves.toMatchObject({ correct: 0 });
  });
});
