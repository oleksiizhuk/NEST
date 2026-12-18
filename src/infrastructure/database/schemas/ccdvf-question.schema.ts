import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ collection: 'ccdvfquestions' })
export class CcdvfQuestionDocument extends Document {
  @Prop({ required: true, unique: true }) questionId: string;
  @Prop({ required: true, index: true }) domain: string;
  @Prop({ required: true }) objective: string;
  @Prop({ required: true }) scenario: string;
  @Prop({ required: true }) question: string;
  @Prop({ required: true, type: [{ id: String, text: String }] }) options: {
    id: string;
    text: string;
  }[];
  @Prop({ required: true, type: [String] }) correctOptionIds: string[];
  @Prop({ required: true }) explanation: string;
  @Prop({ required: true, default: '1.1' }) blueprintVersion: string;
  @Prop({ required: true, index: true }) publishedAt: Date;
}
export const CcdvfQuestionSchema = SchemaFactory.createForClass(
  CcdvfQuestionDocument,
);
