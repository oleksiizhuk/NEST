import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { ConfigModule } from '@nestjs/config';
import { PmCronHttpModule } from '@infrastructure/http/project-manager/pm-cron.module';
import { PmAdminHttpModule } from '@infrastructure/http/pm-admin/pm-admin.module';
import { PmAdminController } from '@infrastructure/http/pm-admin/pm-admin.controller';
import { TelegramHttpModule } from '@infrastructure/http/telegram/telegram.module';
import { PmCronController } from '@infrastructure/http/project-manager/pm-cron.controller';
import { PmKnowledgeController } from '@infrastructure/http/project-manager/pm-knowledge.controller';
import { TelegramController } from '@infrastructure/http/telegram/telegram.controller';
import { AnswerProjectQuestionUseCase } from '@application/project-manager/use-cases/answer-project-question.use-case';
import { WatchProjectUseCase } from '@application/project-manager/use-cases/watch-project.use-case';
import { ConfirmPendingActionUseCase } from '@application/project-manager/use-cases/confirm-pending-action.use-case';
import { PostDailyDigestUseCase } from '@application/project-manager/use-cases/post-daily-digest.use-case';
import { HandleTelegramMessageUseCase } from '@application/telegram/use-cases/handle-telegram-message.use-case';

// Builds the real module graph with only the Mongo models stubbed, so a
// provider that is not exported or not injectable fails here instead of
// failing the production boot.
const MODELS = [
  'ProjectSnapshot',
  'PmChat',
  'PmKnowledge',
  'PmAction',
  'TelegramMessage',
  'TelegramUpdate',
  'PmMemory',
  'PmAlert',
  'PmGolden',
  'PmQuota',
  'PmSettings',
  'PmAdminLogin',
  'PmAdminAttempt',
  'PmAdminApproval',
  'PmTeamReview',
  'PmTeamDay',
  'PmIndex',
  'PmIndexJob',
  'PmAdminTopic',
  'PmAdminTopicDay',
  'PmAudit',
  'PmProposal',
  'PmFeedState',
  'PmQaVerdict',
];

describe('project-manager module wiring', () => {
  it('resolves every controller and provider without a database', async () => {
    let builder = Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ ignoreEnvFile: true }),
        PmCronHttpModule,
        TelegramHttpModule,
        PmAdminHttpModule,
      ],
    });
    for (const name of MODELS) {
      builder = builder.overrideProvider(getModelToken(name)).useValue({});
    }
    const moduleRef = await builder.compile();
    expect(moduleRef.get(PmCronController)).toBeDefined();
    expect(moduleRef.get(PmKnowledgeController)).toBeDefined();
    expect(moduleRef.get(TelegramController)).toBeDefined();
    expect(moduleRef.get(PmAdminController)).toBeDefined();
    // Optional dependencies resolve to undefined when a module forgets to
    // export them; the features behind them would then be silently off
    const optional = (instance: object, field: string) =>
      (instance as Record<string, unknown>)[field];
    expect(
      optional(moduleRef.get(PostDailyDigestUseCase), 'snapshots'),
    ).toBeDefined();
    expect(
      optional(moduleRef.get(AnswerProjectQuestionUseCase), 'search'),
    ).toBeDefined();
    expect(
      optional(moduleRef.get(AnswerProjectQuestionUseCase), 'memory'),
    ).toBeDefined();
    expect(
      optional(moduleRef.get(AnswerProjectQuestionUseCase), 'runtime'),
    ).toBeDefined();
    expect(
      optional(moduleRef.get(AnswerProjectQuestionUseCase), 'index'),
    ).toBeDefined();
    expect(
      optional(moduleRef.get(ConfirmPendingActionUseCase), 'memory'),
    ).toBeDefined();
    const watcher = moduleRef.get(WatchProjectUseCase);
    for (const field of ['memory', 'issues', 'docs', 'design', 'runtime']) {
      expect(optional(watcher, field)).toBeDefined();
    }
    const handler = moduleRef.get(HandleTelegramMessageUseCase);
    for (const field of [
      'pmRuntime',
      'adminLinks',
      'adminApprovals',
      'pmQuota',
      'pmMemory',
      'pmConfig',
      'pmAnswer',
      'pmRefresh',
      'pmChats',
      'pmConfirm',
      'audit',
      'proposals',
      'teamReview',
      'personFeed',
    ]) {
      expect(optional(handler, field)).toBeDefined();
    }
    // The brief folds the feed's news in; without it the morning is back
    // to several messages
    expect(
      optional(moduleRef.get(PostDailyDigestUseCase), 'personFeed'),
    ).toBeDefined();
    await moduleRef.close();
  });
});
