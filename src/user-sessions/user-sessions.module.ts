import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import {
  UserRequestLog,
  UserRequestLogSchema,
} from '../schemas/user-request-log.schema';
import { User, UserSchema } from '../schemas/user.schema';
import { AdminUserSessionsController } from './admin-user-sessions.controller';
import { UserSessionLoggingInterceptor } from './user-session-logging.interceptor';
import { UserSessionsController } from './user-sessions.controller';
import { UserSessionsService } from './user-sessions.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: UserRequestLog.name, schema: UserRequestLogSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [UserSessionsController, AdminUserSessionsController],
  providers: [
    UserSessionsService,
    {
      provide: APP_INTERCEPTOR,
      useClass: UserSessionLoggingInterceptor,
    },
  ],
  exports: [UserSessionsService],
})
export class UserSessionsModule {}
