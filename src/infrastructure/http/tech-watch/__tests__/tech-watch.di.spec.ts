import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { ConfigModule } from '@nestjs/config';
import { TechWatchHttpModule } from '@infrastructure/http/tech-watch/tech-watch.module';
import { TechWatchCronController } from '@infrastructure/http/tech-watch/tech-watch-cron.controller';
import { PostTechTipUseCase } from '@application/tech-watch/use-cases/post-tech-tip.use-case';
import { TECH_WATCH_STORE } from '@application/tech-watch/tech-watch-store.interface';

// The real module graph with only the Mongo connection stubbed, so a
// missing export fails here instead of failing the production boot. The
// Telegram module brings the project manager's models with it; a connection
// that hands out an empty model for any name needs no list of them.
@Global()
@Module({
  providers: [
    { provide: getConnectionToken(), useValue: { model: () => ({}) } },
  ],
  exports: [getConnectionToken()],
})
class NoDatabaseModule {}

describe('tech-watch module wiring', () => {
  it('resolves the controller without a database', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        // A placeholder key: without one the SDK clients in the Telegram
        // graph go looking for credentials after the test has ended
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          load: [() => ({ ANTHROPIC_KEY: 'test-key' })],
        }),
        NoDatabaseModule,
        TechWatchHttpModule,
      ],
    }).compile();

    expect(moduleRef.get(TechWatchCronController)).toBeDefined();
    expect(moduleRef.get(PostTechTipUseCase)).toBeDefined();
    expect(moduleRef.get(TECH_WATCH_STORE)).toBeDefined();
  });
});
