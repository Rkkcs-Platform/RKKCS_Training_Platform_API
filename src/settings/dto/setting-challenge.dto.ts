import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateChallengeSettingDto {
  @IsNumber()
  @Min(1)
  codeCount: number;

  @IsNumber()
  @Min(1)
  codeLength: number;

  @IsString()
  generateTime: string;

  @IsBoolean()
  isAutoRandomCodeCount: boolean;

  @IsOptional()
  @IsBoolean()
  supplementEnabled?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(1)
  supplementCodeCount?: number;

  @IsOptional()
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, {
    message: 'supplementGenerateTime must be HH:mm',
  })
  supplementGenerateTime?: string;

  @IsOptional()
  @IsBoolean()
  supplementIsAutoRandomCodeCount?: boolean;
}

export class ToggleMaintenanceDto {
  @IsBoolean()
  enabled: boolean;

  /** End date as YYYY-MM-DD (Asia/Ho_Chi_Minh). Required when enabling. */
  @ValidateIf((dto: ToggleMaintenanceDto) => dto.enabled === true)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'untilDate must be YYYY-MM-DD',
  })
  untilDate?: string;

  /** End time as HH:mm (Asia/Ho_Chi_Minh). Required when enabling. */
  @ValidateIf((dto: ToggleMaintenanceDto) => dto.enabled === true)
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, {
    message: 'until must be HH:mm',
  })
  until?: string;
}

export class SetLanguageDto {
  @IsString()
  @IsIn(['vi', 'en', 'ja'])
  language: string;
}

export class ToggleLocationTrackingDto {
  @IsBoolean()
  enabled: boolean;
}