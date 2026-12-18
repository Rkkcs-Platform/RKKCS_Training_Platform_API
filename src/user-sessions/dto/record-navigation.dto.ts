import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class RecordNavigationDto {
  @IsString()
  @MaxLength(300)
  route: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  routeName?: string;
}

export class RecordLocationPingDto {
  @IsIn(['granted', 'denied', 'unavailable', 'timeout'])
  permission: 'granted' | 'denied' | 'unavailable' | 'timeout';

  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  accuracy?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  route?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  errorMessage?: string;
}
