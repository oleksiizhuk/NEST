import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import {
  LEARN_PATH_PROGRESS_REPOSITORY,
  LEARN_PATH_USER_REPOSITORY,
} from '@domain/learn-path/learn-path.repository.interface';
import { PASSWORD_HASHER } from '@application/auth/password-hasher.interface';
import { LEARN_PATH_TOKEN_SERVICE } from '@application/learn-path/learn-path-token.interface';
import { LEARN_PATH_CONFIG } from '@application/learn-path/learn-path.config.interface';
import { RegisterLearnPathUserUseCase } from '@application/learn-path/use-cases/register-learn-path-user.use-case';
import { LoginLearnPathUserUseCase } from '@application/learn-path/use-cases/login-learn-path-user.use-case';
import { VerifyLearnPathSessionUseCase } from '@application/learn-path/use-cases/verify-learn-path-session.use-case';
import { GetLearnPathBoardUseCase } from '@application/learn-path/use-cases/get-learn-path-board.use-case';
import { SetLearnPathProgressUseCase } from '@application/learn-path/use-cases/set-learn-path-progress.use-case';
import { LearnPathUserSchema } from '@infrastructure/database/schemas/learn-path-user.schema';
import { LearnPathProgressSchema } from '@infrastructure/database/schemas/learn-path-progress.schema';
import { MongoLearnPathUserRepository } from '@infrastructure/database/repositories/mongo-learn-path-user.repository';
import { MongoLearnPathProgressRepository } from '@infrastructure/database/repositories/mongo-learn-path-progress.repository';
import { BcryptPasswordHasher } from '@infrastructure/security/bcrypt-password-hasher';
import { JwtLearnPathTokenService } from '@infrastructure/learn-path/jwt-learn-path-token.service';
import { learnPathConfig } from '@infrastructure/learn-path/learn-path.config';
import { LearnPathController } from '@infrastructure/http/learn-path/learn-path.controller';
import { LearnPathGuard } from '@infrastructure/http/learn-path/learn-path.guard';

@Module({
  imports: [
    ConfigModule,
    JwtModule.register({}),
    MongooseModule.forFeature([
      { name: 'LearnPathUser', schema: LearnPathUserSchema },
      { name: 'LearnPathProgress', schema: LearnPathProgressSchema },
    ]),
  ],
  controllers: [LearnPathController],
  providers: [
    {
      provide: LEARN_PATH_USER_REPOSITORY,
      useClass: MongoLearnPathUserRepository,
    },
    {
      provide: LEARN_PATH_PROGRESS_REPOSITORY,
      useClass: MongoLearnPathProgressRepository,
    },
    { provide: PASSWORD_HASHER, useClass: BcryptPasswordHasher },
    { provide: LEARN_PATH_TOKEN_SERVICE, useClass: JwtLearnPathTokenService },
    {
      provide: LEARN_PATH_CONFIG,
      useFactory: learnPathConfig,
      inject: [ConfigService],
    },
    LearnPathGuard,
    RegisterLearnPathUserUseCase,
    LoginLearnPathUserUseCase,
    VerifyLearnPathSessionUseCase,
    GetLearnPathBoardUseCase,
    SetLearnPathProgressUseCase,
  ],
})
export class LearnPathHttpModule {}
