import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  CcdvfDomain,
  CcdvfQuestion,
} from '@domain/ccdvf/ccdvf-question.entity';
import { ICcdvfQuestionRepository } from '@domain/ccdvf/ccdvf-question.repository.interface';
import { CcdvfQuestionDocument } from '../schemas/ccdvf-question.schema';
import { CcdvfQuestionMapper } from '../mappers/ccdvf-question.mapper';

@Injectable()
export class MongoCcdvfQuestionRepository implements ICcdvfQuestionRepository {
  constructor(
    @InjectModel(CcdvfQuestionDocument.name)
    private readonly model: Model<CcdvfQuestionDocument>,
  ) {}
  async sample(domains: CcdvfDomain[], limit: number) {
    const docs = await this.model.aggregate([
      { $match: { domain: { $in: domains } } },
      { $sample: { size: limit } },
    ]);
    return docs.map((doc) => CcdvfQuestionMapper.toDomain(doc));
  }
  async findByIds(ids: string[]) {
    const docs = await this.model.find({ questionId: { $in: ids } }).exec();
    return docs.map(CcdvfQuestionMapper.toDomain);
  }
  async insertMany(questions: CcdvfQuestion[]) {
    if (!questions.length) return 0;
    const writes = questions.map((question) => ({
      updateOne: {
        filter: { questionId: question.id },
        update: {
          $setOnInsert: {
            questionId: question.id,
            domain: question.domain,
            objective: question.objective,
            scenario: question.scenario,
            question: question.question,
            options: question.options,
            correctOptionIds: question.correctOptionIds,
            explanation: question.explanation,
            blueprintVersion: question.blueprintVersion,
            publishedAt: question.publishedAt,
          },
        },
        upsert: true,
      },
    }));
    const result = await this.model.bulkWrite(writes);
    return result.upsertedCount;
  }
}
