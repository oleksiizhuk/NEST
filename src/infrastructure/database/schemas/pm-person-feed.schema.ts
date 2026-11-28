import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

// Personal mode: where the feed of one person's tickets stopped reading
@Schema()
export class PmFeedStateDocument extends Document {
  @Prop({ required: true, unique: true })
  person: string;

  @Prop({ required: true })
  cursor: Date;

  @Prop({ required: true })
  notifyFrom: Date;

  @Prop({ required: true })
  updatedAt: Date;
}

export const PmFeedStateSchema =
  SchemaFactory.createForClass(PmFeedStateDocument);

// One QA verdict on one of the person's tickets (passed, or returned with
// what QA wrote)
@Schema()
export class PmQaVerdictDocument extends Document {
  @Prop({ required: true })
  person: string;

  @Prop({ required: true })
  verdictId: string;

  @Prop({ required: true })
  key: string;

  @Prop({ default: '' })
  title: string;

  @Prop({ required: true })
  result: string;

  @Prop({ required: true })
  at: Date;

  @Prop({ default: '' })
  by: string;

  @Prop({ default: '' })
  from: string;

  @Prop({ default: '' })
  to: string;

  @Prop({ default: 0 })
  attempt: number;

  @Prop({ type: Date, default: null })
  sentAt: Date | null;

  @Prop({ type: String, default: null })
  reason: string | null;

  @Prop({ type: String, default: null })
  reasonId: string | null;

  @Prop({ type: String, default: null })
  outcome: string | null;

  @Prop({ type: Date, default: null })
  resentAt: Date | null;

  @Prop({ default: '' })
  status: string;
}

export const PmQaVerdictSchema =
  SchemaFactory.createForClass(PmQaVerdictDocument);
PmQaVerdictSchema.index({ person: 1, verdictId: 1 }, { unique: true });
PmQaVerdictSchema.index({ person: 1, key: 1 });
PmQaVerdictSchema.index({ person: 1, at: -1 });
// Half a year of returns is enough to see a pattern
PmQaVerdictSchema.index({ at: 1 }, { expireAfterSeconds: 180 * 86_400 });
