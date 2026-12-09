import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

// Learn-path accounts: their own collection, never the e-commerce users
@Schema({ collection: 'lpusers', versionKey: false, timestamps: true })
export class LearnPathUserDocument extends Document {
  @Prop({ required: true })
  name: string;

  // Lowercased name; the unique index makes names case-insensitively unique
  @Prop({ required: true, unique: true })
  nameKey: string;

  @Prop({ required: true })
  passwordHash: string;

  @Prop({ required: true, default: 0 })
  failedLogins: number;

  @Prop({ type: Date, default: null })
  lockedUntil: Date | null;
}

export const LearnPathUserSchema = SchemaFactory.createForClass(
  LearnPathUserDocument,
);
