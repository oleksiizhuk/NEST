import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CronSecretGuard } from '@infrastructure/http/project-manager/cron-secret.guard';
import { GenerateCcdvfQuestionsUseCase } from '@application/ccdvf/use-cases/generate-ccdvf-questions.use-case';

@ApiExcludeController()
@UseGuards(CronSecretGuard)
@Controller('cron/ccdvf')
export class CcdvfCronController {
  constructor(private readonly generate: GenerateCcdvfQuestionsUseCase) {}
  @Get('generate') run() {
    return this.generate.execute();
  }
}
