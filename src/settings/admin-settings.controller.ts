import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../common/enums';
import {
  UpdateChallengeSettingDto,
  ToggleMaintenanceDto,
  SetLanguageDto,
  ToggleLocationTrackingDto,
} from './dto/setting-challenge.dto';
import { SettingsService } from './settings.service';

@ApiTags('Admin - Settings')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('admin/settings')
export class AdminSettingsController {
  constructor(private readonly settingService: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Get platform / challenge generation settings' })
  getSettings() {
    return this.settingService.getDefaultSettings();
  }

  @Patch()
  @ApiOperation({ summary: 'Update platform / challenge generation settings' })
  updateSettings(@Body() setting: UpdateChallengeSettingDto) {
    return this.settingService.updateSettingChallenge(setting);
  }

  @Get('maintenance')
  @ApiOperation({ summary: 'Get maintenance mode status' })
  getMaintenanceStatus() {
    return this.settingService.getMaintenanceStatus();
  }

  @Patch('maintenance')
  @ApiOperation({
    summary:
      'Toggle maintenance mode (untilDate=YYYY-MM-DD, until=HH:mm when enabling)',
  })
  setMaintenanceMode(@Body() body: ToggleMaintenanceDto) {
    return this.settingService.setMaintenanceMode(
      body.enabled,
      body.until,
      body.untilDate,
    );
  }

  @Patch('language')
  @ApiOperation({ summary: 'Set default application language' })
  setLanguage(@Body() body: SetLanguageDto) {
    return this.settingService.setLanguage(body.language);
  }

  @Patch('location-tracking')
  @ApiOperation({ summary: 'Toggle user GPS location checking prompt' })
  setLocationTracking(@Body() body: ToggleLocationTrackingDto) {
    return this.settingService.setLocationTracking(body.enabled);
  }
}
