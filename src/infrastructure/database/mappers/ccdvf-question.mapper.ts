import { CcdvfQuestion } from '@domain/ccdvf/ccdvf-question.entity';
import { CcdvfQuestionDocument } from '../schemas/ccdvf-question.schema';

export class CcdvfQuestionMapper {
  static toDomain(doc: CcdvfQuestionDocument) {
    return new CcdvfQuestion(
      doc.questionId,
      doc.domain as CcdvfQuestion['domain'],
      doc.objective,
      doc.scenario,
      doc.question,
      doc.options,
      doc.correctOptionIds,
      doc.explanation,
      '1.1',
      doc.publishedAt,
    );
  }
}
