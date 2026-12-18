import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CcdvfAnswerDto {
  @ApiProperty() @IsString() questionId: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(0)
  @ArrayMaxSize(2)
  @IsString({ each: true })
  selectedOptionIds: string[];
}
export class GradeCcdvfExamDto {
  @ApiProperty({ type: [CcdvfAnswerDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(70)
  @ValidateNested({ each: true })
  @Type(() => CcdvfAnswerDto)
  answers: CcdvfAnswerDto[];
}
export class CcdvfQueryDto {
  @ApiProperty({ required: false, default: 10 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(70)
  limit = 10;
}
