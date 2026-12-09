import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

// The exact name rule (2-32 chars after trimming, letters/digits/space/_-.)
// is checked by LearnPathUser.normalizeName; here only the shape and a bound.
export class LearnPathRegisterHttpDto {
  @ApiProperty({ example: 'Олег' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  name: string;

  @ApiProperty({ minLength: 6, maxLength: 64 })
  @IsString()
  @MinLength(6)
  @MaxLength(64)
  password: string;

  @ApiPropertyOptional({
    description: 'Required when LEARN_PATH_INVITE is set',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  invite?: string;
}

export class LearnPathLoginHttpDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  name: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  password: string;
}
