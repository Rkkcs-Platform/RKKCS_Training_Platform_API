import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { ChallengeBatchType } from '../../common/enums';

export class SubmitCodeDto {
  @ApiProperty({ example: 'AVBCOMMN' })
  @IsString()
  @IsNotEmpty()
  @MinLength(4)
  @MaxLength(16)
  code: string;

  @ApiPropertyOptional({ enum: ChallengeBatchType, default: ChallengeBatchType.DAILY })
  @IsOptional()
  @IsEnum(ChallengeBatchType)
  batchType?: ChallengeBatchType;
}
