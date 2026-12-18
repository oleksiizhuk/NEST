import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetCcdvfQuestionsUseCase } from '@application/ccdvf/use-cases/get-ccdvf-questions.use-case';
import { GradeCcdvfExamUseCase } from '@application/ccdvf/use-cases/grade-ccdvf-exam.use-case';
import { CcdvfQueryDto, GradeCcdvfExamDto } from './dto/ccdvf.dto';

@ApiTags('CCDV-F')
@Controller('ccdvf')
export class CcdvfController {
  constructor(
    private readonly getQuestions: GetCcdvfQuestionsUseCase,
    private readonly grade: GradeCcdvfExamUseCase,
  ) {}
  @Get('questions')
  list(@Query() query: CcdvfQueryDto, @Query('domains') domains = '') {
    return this.getQuestions.execute(
      domains.split(',').filter(Boolean),
      query.limit,
    );
  }
  @Post('grade') gradeExam(@Body() body: GradeCcdvfExamDto) {
    return this.grade.execute(body.answers);
  }
}
