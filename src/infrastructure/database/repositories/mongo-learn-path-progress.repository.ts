import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { LearnPathProgress } from '@domain/learn-path/learn-path-progress.entity';
import { ILearnPathProgressRepository } from '@domain/learn-path/learn-path.repository.interface';
import { LearnPathProgressDocument } from '@infrastructure/database/schemas/learn-path-progress.schema';

@Injectable()
export class MongoLearnPathProgressRepository
  implements ILearnPathProgressRepository
{
  constructor(
    @InjectModel('LearnPathProgress')
    private readonly model: Model<LearnPathProgressDocument>,
  ) {}

  async findAll(): Promise<LearnPathProgress[]> {
    const docs = await this.model
      .find({}, { _id: 0, userId: 1, key: 1, at: 1 })
      .lean<LearnPathProgress[]>()
      .exec();
    return docs.map(({ userId, key, at }) => ({ userId, key, at }));
  }

  countByUser(userId: string): Promise<number> {
    return this.model.countDocuments({ userId }).exec();
  }

  async exists(userId: string, key: string): Promise<boolean> {
    return !!(await this.model.exists({ userId, key }));
  }

  async upsert(userId: string, key: string, at: Date): Promise<void> {
    try {
      await this.model
        .updateOne(
          { userId, key },
          { $setOnInsert: { userId, key, at } },
          { upsert: true },
        )
        .exec();
    } catch (error) {
      // Two parallel upserts of one key: the other one inserted it
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }

  async remove(userId: string, key: string): Promise<void> {
    await this.model.deleteOne({ userId, key }).exec();
  }
}
