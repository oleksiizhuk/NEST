import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PastTip } from '@application/tech-watch/tech-advisor.interface';
import { ITechWatchStore } from '@application/tech-watch/tech-watch-store.interface';
import {
  TechWatchSeenDocument,
  TechWatchTipDocument,
} from '@infrastructure/database/schemas/tech-watch.schema';

const DUPLICATE_KEY = 11000;
// Item keys are `<feed>:<id>`, so a key without a feed name cannot be one
const RUN_LOCK = ':run-lock';
const TITLE_MAX = 300;

@Injectable()
export class MongoTechWatchStore implements ITechWatchStore {
  constructor(
    @InjectModel('TechWatchSeen')
    private readonly seen: Model<TechWatchSeenDocument>,
    @InjectModel('TechWatchTip')
    private readonly tips: Model<TechWatchTipDocument>,
  ) {}

  async unseen(keys: string[]): Promise<string[]> {
    if (!keys.length) return [];
    const found = await this.seen
      .find({ key: { $in: keys } }, { key: 1, _id: 0 })
      .lean();
    const known = new Set(found.map((doc) => doc.key));
    return keys.filter((key) => !known.has(key));
  }

  // Upserts, so marking a key twice (a rerun after a half-failed write) is
  // not an error
  async markSeen(keys: string[], now: Date): Promise<void> {
    if (!keys.length) return;
    await this.seen.bulkWrite(
      [...new Set(keys)].map((key) => ({
        updateOne: {
          filter: { key },
          update: { $setOnInsert: { createdAt: now } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  async recentTips(limit: number): Promise<PastTip[]> {
    const docs = await this.tips
      .find({}, { title: 1, sentAt: 1, _id: 0 })
      .sort({ sentAt: -1 })
      .limit(limit)
      .lean();
    return docs.map((doc) => ({ title: doc.title, sentAt: doc.sentAt }));
  }

  async saveTip(tip: PastTip): Promise<void> {
    await this.tips.create({
      title: tip.title.slice(0, TITLE_MAX),
      sentAt: tip.sentAt,
    });
  }

  // The unique key makes this atomic. A fresh lock does not match the
  // filter, so the upsert tries to insert a second one and fails on the
  // index; a stale lock matches and is re-dated; no lock is inserted.
  async claimRun(now: Date, staleMs: number): Promise<boolean> {
    try {
      await this.seen.updateOne(
        {
          key: RUN_LOCK,
          createdAt: { $lt: new Date(now.getTime() - staleMs) },
        },
        { $set: { createdAt: now } },
        { upsert: true },
      );
      return true;
    } catch (error) {
      if ((error as { code?: number }).code === DUPLICATE_KEY) return false;
      throw error;
    }
  }

  async releaseRun(): Promise<void> {
    await this.seen.deleteOne({ key: RUN_LOCK });
  }
}
