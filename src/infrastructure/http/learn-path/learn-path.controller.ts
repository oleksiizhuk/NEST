import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LearnPathPublicUser } from '@domain/learn-path/learn-path-user.entity';
import {
  LearnPathLoginHttpDto,
  LearnPathRegisterHttpDto,
} from '@infrastructure/http/learn-path/dto/learn-path-auth.dto';
import { LearnPathProgressHttpDto } from '@infrastructure/http/learn-path/dto/learn-path-progress.dto';
import {
  CurrentLearnPathUser,
  LearnPathGuard,
} from '@infrastructure/http/learn-path/learn-path.guard';
import { RegisterLearnPathUserUseCase } from '@application/learn-path/use-cases/register-learn-path-user.use-case';
import { LoginLearnPathUserUseCase } from '@application/learn-path/use-cases/login-learn-path-user.use-case';
import { GetLearnPathBoardUseCase } from '@application/learn-path/use-cases/get-learn-path-board.use-case';
import { SetLearnPathProgressUseCase } from '@application/learn-path/use-cases/set-learn-path-progress.use-case';

@ApiTags('Learn path')
@Controller('learn-path')
export class LearnPathController {
  constructor(
    private readonly register: RegisterLearnPathUserUseCase,
    private readonly login: LoginLearnPathUserUseCase,
    private readonly board: GetLearnPathBoardUseCase,
    private readonly progress: SetLearnPathProgressUseCase,
  ) {}

  @Post('auth/register')
  registerUser(@Body() { name, password, invite }: LearnPathRegisterHttpDto) {
    return this.register.execute({ name, password, invite });
  }

  @Post('auth/login')
  @HttpCode(200)
  logIn(@Body() { name, password }: LearnPathLoginHttpDto) {
    return this.login.execute({ name, password });
  }

  @Get('board')
  @UseGuards(LearnPathGuard)
  @ApiBearerAuth()
  getBoard() {
    return this.board.execute();
  }

  @Put('progress')
  @UseGuards(LearnPathGuard)
  @ApiBearerAuth()
  setProgress(
    @CurrentLearnPathUser() user: LearnPathPublicUser,
    @Body() { key, done }: LearnPathProgressHttpDto,
  ) {
    return this.progress.execute(user.id, { key, done });
  }
}
