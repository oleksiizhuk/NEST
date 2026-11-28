import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  FeedState,
  IPersonFeedStore,
} from '@application/project-manager/person-feed.interface';
import { QaVerdict } from '@application/project-manager/qa-returns';
import {
  PmFeedStateDocument,
  PmQaVerdictDocument,
} from '@infrastructure/database/schemas/pm-person-feed.schema';

const iso = (d: Date | null | undefined): string | null =>
  d ? d.toISOString() : null;

const toVerdict = (d: PmQaVerdictDocument): QaVerdict => ({
  id: d.verdictId,
  key: d.key,
  title: d.title ?? '',
  result: d.result === 'passed' ? 'passed' : 'failed',
  at: d.at.toISOString(),
  by: d.by ?? '',
  from: d.from ?? '',
  to: d.to ?? '',
  attempt: d.attempt ?? 0,
  sentAt: iso(d.sentAt),
  reason: d.reason ?? null,
  reasonId: d.reasonId ?? null,
  outcome:
    d.outcome === 'open' || d.outcome === 'resent' || d.outcome === 'passed'
      ? d.outcome
      : null,
  resentAt: iso(d.resentAt),
  status: d.status ?? '',
});

const date = (value: string | null): Date | null => {
  const t = value ? Date.parse(value) : NaN;
  return Number.isNaN(t) ? null : new Date(t);
};

@Injectable()
export class MongoPersonFeedStore implements IPersonFeedStore {
  constructor(
    @InjectModel('PmFeedState')
    private readonly states: Model<PmFeedStateDocument>,
    @InjectModel('PmQaVerdict')
    private readonly verdicts: Model<PmQaVerdictDocument>,
  ) {}

  async state(person: string): Promise<FeedState | null> {
    const doc = await this.states.findOne({ person }).lean();
    return doc
      ? { person: doc.person, cursor: doc.cursor, notifyFrom: doc.notifyFrom }
      : null;
  }

  async saveState(state: FeedState): Promise<void> {
    await this.states.updateOne(
      { person: state.person },
      {
        $set: { cursor: state.cursor, updatedAt: new Date() },
        // Set once: moving it would announce history
        $setOnInsert: { notifyFrom: state.notifyFrom },
      },
      { upsert: true },
    );
  }

  async saveVerdicts(
    person: string,
    keys: string[],
    verdicts: QaVerdict[],
  ): Promise<void> {
    if (!keys.length) return;
    const rows = verdicts.flatMap((v) => {
      const at = date(v.at);
      return at ? [{ v, at }] : [];
    });
    // Upserts first, then what the history no longer holds: a failure in
    // between leaves extra rows, never missing ones
    if (rows.length)
      await this.verdicts.bulkWrite(
        rows.map(({ v, at }) => ({
          updateOne: {
            filter: { person, verdictId: v.id },
            update: {
              $set: {
                key: v.key,
                title: v.title.slice(0, 300),
                result: v.result,
                at,
                by: v.by.slice(0, 120),
                from: v.from.slice(0, 80),
                to: v.to.slice(0, 80),
                attempt: v.attempt,
                sentAt: date(v.sentAt),
                reason: v.reason,
                reasonId: v.reasonId,
                outcome: v.outcome,
                resentAt: date(v.resentAt),
                status: v.status.slice(0, 80),
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    await this.verdicts.deleteMany({
      person,
      key: { $in: keys },
      verdictId: { $nin: rows.map(({ v }) => v.id) },
    });
  }

  async verdictsSince(person: string, since: Date): Promise<QaVerdict[]> {
    const docs = await this.verdicts
      .find({ person, at: { $gte: since } })
      .sort({ at: -1 })
      .limit(500);
    return docs.map(toVerdict);
  }
}
