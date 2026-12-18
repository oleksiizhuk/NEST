import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CronSecretGuard } from '@infrastructure/http/project-manager/cron-secret.guard';
import { GenerateCcdvfQuestionsUseCase } from '@application/ccdvf/use-cases/generate-ccdvf-questions.use-case';

@ApiExcludeController()
@UseGuards(CronSecretGuard)
@Controller('cron/ccdvf')
export class CcdvfCronController {
  constructor(private readonly generate: GenerateCcdvfQuestionsUseCase) {}
  // Called only by the trainer's "Generate" button (the owner's CRON_SECRET,
  // kept in their localStorage); there is no Vercel Cron for it on purpose.
  @Get('generate') async run() {
    const result = await this.generate.execute();
    if (result.status === 'too-soon')
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'CCDV-F generation runs at most once an hour',
          nextAllowedAt: result.nextAllowedAt.toISOString(),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    return result;
  }
}
