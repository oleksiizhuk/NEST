import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { LearnPathUser } from '@domain/learn-path/learn-path-user.entity';
import {
  ILearnPathUserRepository,
  NewLearnPathUser,
} from '@domain/learn-path/learn-path.repository.interface';
import { LearnPathUserDocument } from '@infrastructure/database/schemas/learn-path-user.schema';
import { LearnPathUserMapper } from '@infrastructure/database/mappers/learn-path-user.mapper';

const DUPLICATE_KEY = 11000;

@Injectable()
export class MongoLearnPathUserRepository implements ILearnPathUserRepository {
  constructor(
    @InjectModel('LearnPathUser')
    private readonly model: Model<LearnPathUserDocument>,
  ) {}

  async create(user: NewLearnPathUser): Promise<LearnPathUser | null> {
    try {
      return LearnPathUserMapper.toDomain(await this.model.create(user));
    } catch (error) {
      if ((error as { code?: number }).code === DUPLICATE_KEY) return null;
      throw error;
    }
  }

  async findByNameKey(nameKey: string): Promise<LearnPathUser | null> {
    const doc = await this.model.findOne({ nameKey }).exec();
    return doc ? LearnPathUserMapper.toDomain(doc) : null;
  }

  async findById(id: string): Promise<LearnPathUser | null> {
    if (!isValidObjectId(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? LearnPathUserMapper.toDomain(doc) : null;
  }

  async findAll(): Promise<LearnPathUser[]> {
    const docs = await this.model.find().sort({ createdAt: 1 }).exec();
    return docs.map((d) => LearnPathUserMapper.toDomain(d));
  }

  count(): Promise<number> {
    return this.model.countDocuments().exec();
  }

  async recordFailedLogin(id: string): Promise<number> {
    const doc = await this.model
      .findByIdAndUpdate(id, { $inc: { failedLogins: 1 } }, { new: true })
      .exec();
    return doc?.failedLogins ?? 0;
  }

  async lock(id: string, until: Date): Promise<void> {
    await this.model
      .updateOne({ _id: id }, { $set: { lockedUntil: until, failedLogins: 0 } })
      .exec();
  }

  async resetFailedLogins(id: string): Promise<void> {
    await this.model
      .updateOne({ _id: id }, { $set: { failedLogins: 0, lockedUntil: null } })
      .exec();
  }
}
