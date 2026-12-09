import { IsBoolean, IsString, Matches, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  PROGRESS_KEY_MAX,
  PROGRESS_KEY_PATTERN,
} from '@domain/learn-path/learn-path-progress.entity';

export class LearnPathProgressHttpDto {
  @ApiProperty({ example: 'habit:gym:2026-12-09', maxLength: PROGRESS_KEY_MAX })
  @IsString()
  @MaxLength(PROGRESS_KEY_MAX)
  @Matches(PROGRESS_KEY_PATTERN, {
    message: 'key may contain only A-Z a-z 0-9 : # . _ -',
  })
  key: string;

  @ApiProperty()
  @IsBoolean()
  done: boolean;
}
