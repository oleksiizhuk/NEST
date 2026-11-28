import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

const DAY_SECONDS = 86_400;

// A feed item a sent tip was chosen from (`<feed>:<entry id>`), and under
// one fixed key the lock of the run in progress. No Mongoose timestamps:
// the lock's date is rewritten when a dead run's lock is taken over.
@Schema({ collection: 'techwatchseen' })
export class TechWatchSeenDocument extends Document {
  @Prop({ required: true, unique: true })
  key: string;

  @Prop({ required: true })
  createdAt: Date;
}

export const TechWatchSeenSchema = SchemaFactory.createForClass(
  TechWatchSeenDocument,
);
// Items older than two weeks are not offered anyway; half a year also
// covers a feed that re-dates an old entry
TechWatchSeenSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 180 * DAY_SECONDS },
);

// A tip that was sent: its first line, shown to the model so the next tips
// are about something else
@Schema({ collection: 'techwatchtips' })
export class TechWatchTipDocument extends Document {
  @Prop({ required: true })
  title: string;

  @Prop({ required: true })
  sentAt: Date;
}

export const TechWatchTipSchema =
  SchemaFactory.createForClass(TechWatchTipDocument);
// Only the last few are read; a subject may come back after half a year
TechWatchTipSchema.index(
  { sentAt: 1 },
  { expireAfterSeconds: 180 * DAY_SECONDS },
);
