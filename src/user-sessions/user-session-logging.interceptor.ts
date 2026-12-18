import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import { UserRole } from '../common/enums';
import type { UserDocument } from '../schemas/user.schema';
import {
  describeUserRequest,
  extractFullClientDetails,
} from './user-agent.util';
import { UserSessionsService } from './user-sessions.service';

@Injectable()
export class UserSessionLoggingInterceptor implements NestInterceptor {
  constructor(private readonly userSessionsService: UserSessionsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<
      Request & { user?: UserDocument }
    >();
    const res = context.switchToHttp().getResponse<Response>();

    const rawUrl = req.originalUrl || req.url || '';
    const cleanPath = rawUrl.split('?')[0].replace(/^\/api\/v1/, '') || '/';

    // Skip admin endpoints, health/maintenance checks, and explicit SPA session-event endpoints
    if (
      cleanPath.startsWith('/admin') ||
      cleanPath.startsWith('/user/session-events/') ||
      cleanPath === '/setting/maintenance' ||
      cleanPath === '/health' ||
      cleanPath === '/ping'
    ) {
      return next.handle();
    }

    const startTime = Date.now();

    const record = (statusCode: number, responseBody?: unknown) => {
      let userId: string | undefined;
      let role: string | undefined;

      if (req.user && req.user._id) {
        userId = req.user._id.toString();
        role = req.user.role;
      } else if (
        cleanPath === '/auth/login' &&
        responseBody &&
        typeof responseBody === 'object' &&
        'user' in responseBody
      ) {
        const authUser = (
          responseBody as { user?: { id?: string; role?: string } }
        ).user;
        userId = authUser?.id;
        role = authUser?.role;
      }

      if (!userId || role === UserRole.ADMIN) {
        return;
      }

      const headers = (req.headers ?? {}) as Record<string, unknown>;
      const { device, browser, os, userAgent, browserInfo, clientGeo } =
        extractFullClientDetails(headers);

      const clientRouteHeader = headers['x-client-route'];
      const clientRoute = Array.isArray(clientRouteHeader)
        ? String(clientRouteHeader[0] ?? '')
        : typeof clientRouteHeader === 'string'
          ? clientRouteHeader
          : '';

      const sessionIdHeader = headers['x-session-id'];
      const sessionId = Array.isArray(sessionIdHeader)
        ? String(sessionIdHeader[0] ?? '')
        : typeof sessionIdHeader === 'string'
          ? sessionIdHeader
          : undefined;

      const { actionLabel, detail } = describeUserRequest({
        method: req.method,
        endpoint: rawUrl,
        clientRoute,
        body:
          req.body && typeof req.body === 'object'
            ? (req.body as Record<string, unknown>)
            : undefined,
        query:
          req.query && typeof req.query === 'object'
            ? (req.query as Record<string, unknown>)
            : undefined,
      });

      const forwardedFor = headers['x-forwarded-for'];
      const ip =
        (Array.isArray(forwardedFor)
          ? String(forwardedFor[0] ?? '')
          : typeof forwardedFor === 'string'
            ? forwardedFor.split(',')[0].trim()
            : '') ||
        req.ip ||
        undefined;

      this.userSessionsService.recordRequest({
        userId,
        sessionId,
        method: req.method,
        endpoint: rawUrl,
        clientRoute,
        actionLabel,
        detail,
        statusCode,
        durationMs: Math.max(0, Date.now() - startTime),
        device,
        browser,
        os,
        browserInfo,
        clientGeo,
        ip,
        userAgent,
      });
    };

    return next.handle().pipe(
      tap({
        next: (responseBody) => {
          record(res.statusCode || 200, responseBody);
        },
        error: (err: unknown) => {
          const status =
            err instanceof HttpException
              ? err.getStatus()
              : res.statusCode >= 400
                ? res.statusCode
                : 500;
          record(status);
        },
      }),
    );
  }
}
