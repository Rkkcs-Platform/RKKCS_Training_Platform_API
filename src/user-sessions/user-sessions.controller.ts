import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { UserRole } from '../common/enums';
import type { UserDocument } from '../schemas/user.schema';
import {
  RecordLocationPingDto,
  RecordNavigationDto,
} from './dto/record-navigation.dto';
import { UserSessionsService } from './user-sessions.service';

@ApiTags('User - Session Events')
@ApiBearerAuth()
@Controller('user/session-events')
export class UserSessionsController {
  constructor(private readonly userSessionsService: UserSessionsService) {}

  @Post('navigate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Record SPA router navigation event' })
  recordNavigation(
    @CurrentUser() user: UserDocument,
    @Body() dto: RecordNavigationDto,
    @Req() req: Request,
  ) {
    if (user.role === UserRole.ADMIN) return;

    const headers = (req.headers ?? {}) as Record<string, unknown>;
    const forwardedFor = headers['x-forwarded-for'];
    const ip =
      (Array.isArray(forwardedFor)
        ? String(forwardedFor[0] ?? '')
        : typeof forwardedFor === 'string'
          ? forwardedFor.split(',')[0].trim()
          : '') ||
      req.ip ||
      undefined;

    this.userSessionsService.recordNavigation({
      userId: user._id,
      route: dto.route,
      routeName: dto.routeName,
      headers,
      ip,
    });
  }

  @Post('location')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Record GPS permission / coordinates when location checking is enabled' })
  recordLocation(
    @CurrentUser() user: UserDocument,
    @Body() dto: RecordLocationPingDto,
    @Req() req: Request,
  ) {
    if (user.role === UserRole.ADMIN) return;

    const headers = (req.headers ?? {}) as Record<string, unknown>;
    const forwardedFor = headers['x-forwarded-for'];
    const ip =
      (Array.isArray(forwardedFor)
        ? String(forwardedFor[0] ?? '')
        : typeof forwardedFor === 'string'
          ? forwardedFor.split(',')[0].trim()
          : '') ||
      req.ip ||
      undefined;

    this.userSessionsService.recordLocationPing({
      userId: user._id,
      permission: dto.permission,
      lat: dto.lat,
      lng: dto.lng,
      accuracy: dto.accuracy,
      route: dto.route,
      errorMessage: dto.errorMessage,
      headers,
      ip,
    });
  }
}
