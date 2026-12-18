import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../common/enums';
import { UserSessionsService } from './user-sessions.service';

@ApiTags('Admin - User Sessions')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('admin/user-sessions')
export class AdminUserSessionsController {
  constructor(private readonly userSessionsService: UserSessionsService) {}

  @Get()
  @ApiOperation({ summary: 'List daily user sessions grouped by date and user' })
  listDailySessions(
    @Query('date') date?: string,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.userSessionsService.listDailySessions({
      date,
      search,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get(':userId/timeline')
  @ApiOperation({ summary: 'Get full request and route timeline for a user on a date' })
  getUserDayTimeline(
    @Param('userId') userId: string,
    @Query('date') date: string,
    @Query('category') category?: 'all' | 'navigate' | 'action' | 'query',
  ) {
    return this.userSessionsService.getUserDayTimeline({
      userId,
      date,
      category,
    });
  }
}
