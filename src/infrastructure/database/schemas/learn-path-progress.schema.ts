import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

// One document per checked step or habit day of a learn-path user
@Schema({ collection: 'lpprogress', versionKey: false })
export class LearnPathProgressDocument extends Document {
  @Prop({ required: true })
  userId: string;

  @Prop({ required: true })
  key: string;

  @Prop({ required: true })
  at: Date;
}

export const LearnPathProgressSchema = SchemaFactory.createForClass(
  LearnPathProgressDocument,
);
LearnPathProgressSchema.index({ userId: 1, key: 1 }, { unique: true });
