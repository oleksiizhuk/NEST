import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CronSecretGuard } from '@infrastructure/http/project-manager/cron-secret.guard';
import { PostTechTipUseCase } from '@application/tech-watch/use-cases/post-tech-tip.use-case';

@ApiExcludeController()
@UseGuards(CronSecretGuard)
@Controller('cron/tips')
export class TechWatchCronController {
  constructor(private readonly tip: PostTechTipUseCase) {}

  // Vercel Cron, twice a week: one tech tip to the owner in Telegram.
  // ?dry=1 returns the message it would send (the model is still called)
  // without sending or recording anything.
  @Get('post')
  run(@Query('dry') dry?: string) {
    return this.tip.execute(new Date(), dry === '1');
  }
}
