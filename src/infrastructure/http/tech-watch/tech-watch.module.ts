import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { TelegramInfraModule } from '@infrastructure/telegram/telegram.module';
import { CronSecretGuard } from '@infrastructure/http/project-manager/cron-secret.guard';
import { TechWatchCronController } from '@infrastructure/http/tech-watch/tech-watch-cron.controller';
import { PostTechTipUseCase } from '@application/tech-watch/use-cases/post-tech-tip.use-case';
import { TECH_FEED_READER } from '@application/tech-watch/tech-feed.interface';
import { TECH_ADVISOR } from '@application/tech-watch/tech-advisor.interface';
import { TECH_WATCH_STORE } from '@application/tech-watch/tech-watch-store.interface';
import { TECH_WATCH_CONFIG } from '@application/tech-watch/tech-watch.config.interface';
import { HttpTechFeedReader } from '@infrastructure/tech-watch/http-feed-reader';
import { AnthropicTechAdvisor } from '@infrastructure/tech-watch/anthropic-tech-advisor';
import { techWatchConfig } from '@infrastructure/tech-watch/tech-watch.config';
import { MongoTechWatchStore } from '@infrastructure/database/repositories/mongo-tech-watch-store';
import {
  TechWatchSeenSchema,
  TechWatchTipSchema,
} from '@infrastructure/database/schemas/tech-watch.schema';

@Module({
  imports: [
    ConfigModule,
    TelegramInfraModule,
    MongooseModule.forFeature([
      { name: 'TechWatchSeen', schema: TechWatchSeenSchema },
      { name: 'TechWatchTip', schema: TechWatchTipSchema },
    ]),
  ],
  controllers: [TechWatchCronController],
  providers: [
    CronSecretGuard,
    PostTechTipUseCase,
    { provide: TECH_FEED_READER, useClass: HttpTechFeedReader },
    { provide: TECH_ADVISOR, useClass: AnthropicTechAdvisor },
    { provide: TECH_WATCH_STORE, useClass: MongoTechWatchStore },
    {
      provide: TECH_WATCH_CONFIG,
      useFactory: techWatchConfig,
      inject: [ConfigService],
    },
  ],
})
export class TechWatchHttpModule {}
