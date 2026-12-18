import { Inject, Injectable } from '@nestjs/common';
import {
  CCDVF_QUESTION_REPOSITORY,
  ICcdvfQuestionRepository,
} from '@domain/ccdvf/ccdvf-question.repository.interface';

export type CcdvfSubmittedAnswer = {
  questionId: string;
  selectedOptionIds: string[];
};
const same = (left: string[], right: string[]) =>
  left.length === right.length &&
  [...left].sort().every((value, index) => value === [...right].sort()[index]);

@Injectable()
export class GradeCcdvfExamUseCase {
  constructor(
    @Inject(CCDVF_QUESTION_REPOSITORY)
    private readonly questions: ICcdvfQuestionRepository,
  ) {}
  async execute(answers: CcdvfSubmittedAnswer[]) {
    const found = await this.questions.findByIds(
      answers.map((answer) => answer.questionId),
    );
    const byId = new Map(found.map((question) => [question.id, question]));
    const results = answers.map((answer) => {
      const question = byId.get(answer.questionId);
      return question
        ? {
            questionId: answer.questionId,
            correct: same(answer.selectedOptionIds, question.correctOptionIds),
            correctOptionIds: question.correctOptionIds,
            explanation: question.explanation,
          }
        : {
            questionId: answer.questionId,
            correct: false,
            correctOptionIds: [],
            explanation: 'Question is no longer available.',
          };
    });
    return {
      correct: results.filter((result) => result.correct).length,
      total: results.length,
      results,
    };
  }
}
