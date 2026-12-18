import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { GenerateCcdvfQuestionsUseCase } from '@application/ccdvf/use-cases/generate-ccdvf-questions.use-case';

@ApiExcludeController()
@Controller('cron/ccdvf')
export class CcdvfCronController {
  constructor(private readonly generate: GenerateCcdvfQuestionsUseCase) {}
  // Public: called by the trainer's "Generate" button, which has no secret to
  // send. The spend cap is the global once-an-hour slot in the use case;
  // there is no Vercel Cron for it on purpose.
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
