import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_MAX_USERS,
  LearnPathConfig,
} from '@application/learn-path/learn-path.config.interface';

export function learnPathConfig(config: ConfigService): LearnPathConfig {
  const raw = (config.get<string>('LEARN_PATH_MAX_USERS') ?? '').trim();
  const parsed = Number(raw);
  return {
    invite: (config.get<string>('LEARN_PATH_INVITE') ?? '').trim(),
    maxUsers:
      raw !== '' && Number.isInteger(parsed) && parsed >= 0
        ? parsed
        : DEFAULT_MAX_USERS,
  };
}
