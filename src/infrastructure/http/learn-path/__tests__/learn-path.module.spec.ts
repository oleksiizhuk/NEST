import { Global, Module, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { ConfigModule } from '@nestjs/config';
import { LearnPathHttpModule } from '@infrastructure/http/learn-path/learn-path.module';
import { LearnPathController } from '@infrastructure/http/learn-path/learn-path.controller';
import { LearnPathGuard } from '@infrastructure/http/learn-path/learn-path.guard';
import {
  LearnPathLoginHttpDto,
  LearnPathRegisterHttpDto,
} from '@infrastructure/http/learn-path/dto/learn-path-auth.dto';
import { LearnPathProgressHttpDto } from '@infrastructure/http/learn-path/dto/learn-path-progress.dto';
import { LearnPathUserSchema } from '@infrastructure/database/schemas/learn-path-user.schema';
import { LearnPathProgressSchema } from '@infrastructure/database/schemas/learn-path-progress.schema';
import { LEARN_PATH_CONFIG } from '@application/learn-path/learn-path.config.interface';

// The real module graph with only the Mongo connection stubbed
@Global()
@Module({
  providers: [
    { provide: getConnectionToken(), useValue: { model: () => ({}) } },
  ],
  exports: [getConnectionToken()],
})
class NoDatabaseModule {}

describe('learn-path module wiring', () => {
  it('resolves the controller, guard and config without a database', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          load: [() => ({ LEARN_PATH_MAX_USERS: '3' })],
        }),
        NoDatabaseModule,
        LearnPathHttpModule,
      ],
    }).compile();

    expect(moduleRef.get(LearnPathController)).toBeDefined();
    expect(moduleRef.get(LearnPathGuard)).toBeDefined();
    expect(moduleRef.get(LEARN_PATH_CONFIG)).toMatchObject({ maxUsers: 3 });
  });
});

describe('learn-path schemas', () => {
  it('use their own collections with unique indexes', () => {
    expect(LearnPathUserSchema.get('collection')).toBe('lpusers');
    expect(LearnPathProgressSchema.get('collection')).toBe('lpprogress');
    expect(LearnPathUserSchema.path('nameKey').options.unique).toBe(true);
    expect(LearnPathProgressSchema.indexes()).toContainEqual([
      { userId: 1, key: 1 },
      expect.objectContaining({ unique: true }),
    ]);
  });
});

// Same options as main.ts
describe('learn-path DTOs under the global ValidationPipe', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const check = (metatype: new () => object, value: object) =>
    pipe.transform(value, { type: 'body', metatype });

  it('accepts register with and without invite', async () => {
    await expect(
      check(LearnPathRegisterHttpDto, { name: 'Олег', password: '123456' }),
    ).resolves.toBeDefined();
    await expect(
      check(LearnPathRegisterHttpDto, {
        name: 'Олег',
        password: '123456',
        invite: 'abc',
      }),
    ).resolves.toBeDefined();
  });

  it('rejects short/long passwords and unknown fields', async () => {
    for (const body of [
      { name: 'Oleh', password: '12345' },
      { name: 'Oleh', password: 'x'.repeat(65) },
      { name: 'Oleh', password: '123456', role: 'admin' },
    ])
      await expect(check(LearnPathRegisterHttpDto, body)).rejects.toBeDefined();
  });

  it('accepts login and progress bodies of the contract', async () => {
    await expect(
      check(LearnPathLoginHttpDto, { name: 'Oleh', password: 'x' }),
    ).resolves.toBeDefined();
    await expect(
      check(LearnPathProgressHttpDto, {
        key: 'rn-monorepo-init#2',
        done: true,
      }),
    ).resolves.toBeDefined();
  });

  it('rejects bad progress bodies', async () => {
    for (const body of [
      { key: 'a b', done: true },
      { key: 'x'.repeat(121), done: false },
      { key: 'ok', done: 'yes' },
      { key: 'ok' },
    ])
      await expect(check(LearnPathProgressHttpDto, body)).rejects.toBeDefined();
  });
});
