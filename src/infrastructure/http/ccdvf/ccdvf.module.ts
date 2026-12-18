import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { CCDVF_QUESTION_REPOSITORY } from '@domain/ccdvf/ccdvf-question.repository.interface';
import { CCDVF_GENERATOR } from '@application/ccdvf/ccdvf-generator.interface';
import { GetCcdvfQuestionsUseCase } from '@application/ccdvf/use-cases/get-ccdvf-questions.use-case';
import { GradeCcdvfExamUseCase } from '@application/ccdvf/use-cases/grade-ccdvf-exam.use-case';
import { GenerateCcdvfQuestionsUseCase } from '@application/ccdvf/use-cases/generate-ccdvf-questions.use-case';
import {
  CcdvfQuestionDocument,
  CcdvfQuestionSchema,
} from '@infrastructure/database/schemas/ccdvf-question.schema';
import { MongoCcdvfQuestionRepository } from '@infrastructure/database/repositories/mongo-ccdvf-question.repository';
import { AnthropicCcdvfGenerator } from '@infrastructure/anthropic/anthropic-ccdvf-generator';
import { CronSecretGuard } from '@infrastructure/http/project-manager/cron-secret.guard';
import { CcdvfController } from './ccdvf.controller';
import { CcdvfCronController } from './ccdvf-cron.controller';

@Module({
  imports: [
    ConfigModule,
    MongooseModule.forFeature([
      { name: CcdvfQuestionDocument.name, schema: CcdvfQuestionSchema },
    ]),
  ],
  controllers: [CcdvfController, CcdvfCronController],
  providers: [
    {
      provide: CCDVF_QUESTION_REPOSITORY,
      useClass: MongoCcdvfQuestionRepository,
    },
    { provide: CCDVF_GENERATOR, useClass: AnthropicCcdvfGenerator },
    GetCcdvfQuestionsUseCase,
    GradeCcdvfExamUseCase,
    GenerateCcdvfQuestionsUseCase,
    CronSecretGuard,
  ],
})
export class CcdvfHttpModule {}
