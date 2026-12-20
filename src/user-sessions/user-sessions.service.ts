import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, PipelineStage, Types } from 'mongoose';
import {
  buildPaginationMeta,
  getTodayDate,
  isValidDateString,
  parsePagination,
} from '../common/utils';
import {
  type BrowserMetadata,
  type RequestLocationInfo,
  UserRequestLog,
  UserRequestLogDocument,
} from '../schemas/user-request-log.schema';
import { User, UserDocument } from '../schemas/user.schema';
import {
  cleanIpAddress,
  resolveGpsLocation,
  resolveIpLocation,
  stripIpPrefix,
} from './ip-geo.util';
import {
  describeRouteVi,
  extractFullClientDetails,
  type ParsedClientGeoHeader,
} from './user-agent.util';

export interface RecordUserRequestInput {
  userId: Types.ObjectId | string;
  sessionId?: string;
  method: string;
  endpoint: string;
  clientRoute?: string;
  actionLabel: string;
  detail?: string;
  statusCode?: number;
  durationMs?: number;
  device: string;
  browser: string;
  os?: string;
  browserInfo?: BrowserMetadata;
  clientGeo?: ParsedClientGeoHeader;
  ip?: string;
  userAgent?: string;
}

@Injectable()
export class UserSessionsService {
  private readonly logger = new Logger(UserSessionsService.name);

  constructor(
    @InjectModel(UserRequestLog.name)
    private readonly requestLogModel: Model<UserRequestLogDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
  ) {}

  recordRequest(input: RecordUserRequestInput): void {
    void this.persist(input).catch((error) => {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(`Failed to write user request log: ${msg}`);
    });
  }

  recordNavigation(params: {
    userId: Types.ObjectId | string;
    route: string;
    routeName?: string;
    headers: Record<string, unknown>;
    ip?: string;
  }): void {
    const { device, browser, os, userAgent, browserInfo, clientGeo } =
      extractFullClientDetails(params.headers);
    const sessionIdHeader = params.headers['x-session-id'];
    const sessionId = Array.isArray(sessionIdHeader)
      ? String(sessionIdHeader[0] ?? '')
      : typeof sessionIdHeader === 'string'
        ? sessionIdHeader
        : undefined;

    const cleanRoute = params.route.trim() || '/';
    const screenName = describeRouteVi(cleanRoute);

    this.recordRequest({
      userId: params.userId,
      sessionId,
      method: 'NAVIGATE',
      endpoint: cleanRoute,
      clientRoute: cleanRoute,
      actionLabel: `Vào màn hình ${screenName}`,
      detail: `Router: ${cleanRoute}`,
      statusCode: 200,
      durationMs: 0,
      device,
      browser,
      os,
      browserInfo,
      clientGeo,
      ip: params.ip,
      userAgent,
    });
  }

  recordLocationPing(params: {
    userId: Types.ObjectId | string;
    lat?: number;
    lng?: number;
    accuracy?: number;
    permission: 'granted' | 'denied' | 'unavailable' | 'timeout';
    route?: string;
    errorMessage?: string;
    headers: Record<string, unknown>;
    ip?: string;
  }): void {
    const { device, browser, os, userAgent, browserInfo } =
      extractFullClientDetails(params.headers);
    const sessionIdHeader = params.headers['x-session-id'];
    const sessionId = Array.isArray(sessionIdHeader)
      ? String(sessionIdHeader[0] ?? '')
      : typeof sessionIdHeader === 'string'
        ? sessionIdHeader
        : undefined;

    const cleanRoute = params.route?.trim() || '/';
    const isGranted =
      params.permission === 'granted' &&
      typeof params.lat === 'number' &&
      typeof params.lng === 'number';

    let actionLabel = 'Từ chối cấp quyền vị trí GPS';
    let detail = params.errorMessage?.trim() || 'Chuyển sang định vị theo IP';

    if (isGranted) {
      actionLabel = 'Xác nhận vị trí GPS';
      detail = `GPS: ${params.lat!.toFixed(5)}, ${params.lng!.toFixed(5)} (±${Math.round(params.accuracy ?? 0)}m)`;
    } else if (params.permission === 'unavailable') {
      actionLabel = 'Không lấy được GPS (Thiết bị đang tắt Vị trí)';
      detail =
        params.errorMessage?.trim() ||
        'GPS hệ thống trên điện thoại đang tắt · Fallback định vị IP';
    } else if (params.permission === 'timeout') {
      actionLabel = 'Quá thời gian chờ xác nhận GPS';
      detail =
        params.errorMessage?.trim() ||
        'Chưa xác nhận quyền hoặc sóng GPS yếu · Fallback định vị IP';
    }

    this.recordRequest({
      userId: params.userId,
      sessionId,
      method: 'LOCATION',
      endpoint: '/user/session-events/location',
      clientRoute: cleanRoute,
      actionLabel,
      detail,
      statusCode: 200,
      durationMs: 0,
      device,
      browser,
      os,
      browserInfo,
      clientGeo: {
        lat: params.lat,
        lng: params.lng,
        accuracy: params.accuracy,
        permission: params.permission,
        gpsError: !isGranted ? params.errorMessage?.trim() : undefined,
      },
      ip: params.ip,
      userAgent,
    });
  }

  async listDailySessions(query: {
    date?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const { page, limit, skip } = parsePagination(query.page, query.limit ?? 30);
    const matchStage: Record<string, unknown> = {};

    if (query.date?.trim()) {
      if (!isValidDateString(query.date.trim())) {
        throw new BadRequestException('Invalid date format. Use YYYY-MM-DD');
      }
      matchStage.date = query.date.trim();
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      const matchedUsers = await this.userModel
        .find({
          $or: [{ name: regex }, { email: regex }, { staffCode: regex }],
        })
        .select('_id')
        .lean()
        .exec();

      if (!matchedUsers.length) {
        return {
          items: [],
          meta: buildPaginationMeta(0, page, limit),
        };
      }
      matchStage.userId = { $in: matchedUsers.map((u) => u._id) };
    }

    const baseGroupPipeline: PipelineStage[] = [
      ...(Object.keys(matchStage).length ? [{ $match: matchStage }] : []),
      {
        $group: {
          _id: { date: '$date', userId: '$userId' },
          firstActivityAt: { $min: '$createdAt' },
          lastActivityAt: { $max: '$createdAt' },
          totalRequests: { $sum: 1 },
          codeSubmitCount: {
            $sum: {
              $cond: [
                {
                  $in: [
                    '$actionLabel',
                    ['Nhập mã vận đơn', 'Đối soát lại mã vận đơn'],
                  ],
                },
                1,
                0,
              ],
            },
          },
          devices: { $addToSet: '$device' },
          browsers: { $addToSet: '$browser' },
          osList: { $addToSet: '$os' },
          locations: { $addToSet: '$location.label' },
          ips: { $addToSet: '$ip' },
          locationEntries: {
            $addToSet: {
              source: '$location.source',
              label: '$location.label',
            },
          },
          hasGps: {
            $max: {
              $cond: [{ $eq: ['$location.source', 'gps'] }, 1, 0],
            },
          },
          emulationSuspected: {
            $max: {
              $cond: [{ $eq: ['$browserInfo.emulationSuspected', true] }, 1, 0],
            },
          },
          routes: { $addToSet: '$clientRoute' },
        },
      },
    ];

    const [rows, countRows] = await Promise.all([
      this.requestLogModel
        .aggregate<{
          _id: { date: string; userId: Types.ObjectId };
          firstActivityAt: Date;
          lastActivityAt: Date;
          totalRequests: number;
          codeSubmitCount: number;
          devices: string[];
          browsers: string[];
          osList: string[];
          locations: string[];
          ips?: string[];
          locationEntries?: Array<{ source?: 'gps' | 'ip'; label?: string }>;
          hasGps: number;
          emulationSuspected: number;
          routes: string[];
        }>([
          ...baseGroupPipeline,
          { $sort: { '_id.date': -1, lastActivityAt: -1 } },
          { $skip: skip },
          { $limit: limit },
        ])
        .exec(),
      this.requestLogModel
        .aggregate<{ total: number }>([
          ...baseGroupPipeline,
          { $count: 'total' },
        ])
        .exec(),
    ]);

    const total = countRows[0]?.total ?? 0;
    const userIds = [...new Set(rows.map((r) => r._id.userId.toString()))].map(
      (id) => new Types.ObjectId(id),
    );
    const users = userIds.length
      ? await this.userModel
          .find({ _id: { $in: userIds } })
          .select('name email staffCode role')
          .lean()
          .exec()
      : [];
    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    const items = await Promise.all(rows.map(async (row) => {
      const user = userMap.get(row._id.userId.toString());
      const email = user?.email ?? '';
      const username = email.includes('@')
        ? email.split('@')[0]
        : user?.staffCode || user?.name || 'user';

      const seenBadges = new Set<string>();
      const locationBadges: Array<{ source: 'gps' | 'ip'; label: string }> = [];
      const gpsEntries = (row.locationEntries ?? []).filter(
        (entry) => entry?.source === 'gps',
      );
      for (const entry of gpsEntries) {
        const cleanLabel = stripIpPrefix(entry?.label);
        if (!cleanLabel) continue;
        const key = `gps:${cleanLabel}`;
        if (!seenBadges.has(key)) {
          seenBadges.add(key);
          locationBadges.push({ source: 'gps', label: cleanLabel });
        }
      }

      const uniqueIps = [...new Set((row.ips ?? []).map((ip) => cleanIpAddress(ip)).filter(Boolean))];
      const ipInfos = await Promise.all(
        uniqueIps.map((ip) => resolveIpLocation(ip)),
      );
      for (const ipInfo of ipInfos) {
        const cleanLabel = stripIpPrefix(ipInfo.label);
        if (!cleanLabel) continue;
        const key = `ip:${cleanLabel}`;
        if (!seenBadges.has(key)) {
          seenBadges.add(key);
          locationBadges.push({ source: 'ip', label: cleanLabel });
        }
      }

      if (!locationBadges.length) {
        for (const entry of row.locationEntries ?? []) {
          const cleanLabel = stripIpPrefix(entry?.label);
          if (!cleanLabel) continue;
          const source: 'gps' | 'ip' = entry?.source === 'gps' ? 'gps' : 'ip';
          const key = `${source}:${cleanLabel}`;
          if (!seenBadges.has(key)) {
            seenBadges.add(key);
            locationBadges.push({ source, label: cleanLabel });
          }
        }
      }

      return {
        date: row._id.date,
        userId: row._id.userId.toString(),
        user: {
          id: row._id.userId.toString(),
          username,
          name: user?.name ?? 'Unknown User',
          email,
          staffCode: user?.staffCode ?? '',
        },
        firstActivityAt: row.firstActivityAt,
        lastActivityAt: row.lastActivityAt,
        totalRequests: row.totalRequests,
        codeSubmitCount: row.codeSubmitCount,
        devices: (row.devices ?? []).filter(Boolean),
        browsers: (row.browsers ?? []).filter(Boolean),
        osList: (row.osList ?? []).filter(Boolean),
        locations: locationBadges.map((badge) => badge.label),
        locationBadges,
        hasGps: Boolean(row.hasGps),
        emulationSuspected: Boolean(row.emulationSuspected),
        routes: (row.routes ?? []).filter(Boolean),
      };
    }));

    return {
      items,
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async getUserDayTimeline(params: {
    userId: string;
    date: string;
    category?: 'all' | 'navigate' | 'action' | 'query';
  }) {
    if (!Types.ObjectId.isValid(params.userId)) {
      throw new BadRequestException('Invalid userId');
    }
    if (!isValidDateString(params.date)) {
      throw new BadRequestException('Invalid date format. Use YYYY-MM-DD');
    }

    const user = await this.userModel
      .findById(params.userId)
      .select('name email staffCode role')
      .lean()
      .exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const filter: Record<string, unknown> = {
      userId: new Types.ObjectId(params.userId),
      date: params.date,
    };

    if (params.category === 'navigate') {
      filter.method = 'NAVIGATE';
    } else if (params.category === 'action') {
      filter.method = { $in: ['POST', 'PATCH', 'PUT', 'DELETE', 'LOCATION'] };
    } else if (params.category === 'query') {
      filter.method = 'GET';
    }

    const logs = await this.requestLogModel
      .find(filter)
      .sort({ createdAt: 1 })
      .limit(2000)
      .lean()
      .exec();

    const email = user.email ?? '';
    const username = email.includes('@')
      ? email.split('@')[0]
      : user.staffCode || user.name || 'user';

    return {
      date: params.date,
      user: {
        id: user._id.toString(),
        username,
        name: user.name,
        email,
        staffCode: user.staffCode ?? '',
      },
      total: logs.length,
      items: await Promise.all(
        logs.map(async (log) => {
          let location = log.location;
          if (location?.source === 'ip' && log.ip) {
            location = await resolveIpLocation(
              log.ip,
              location.gpsPermission,
              location.gpsError,
            );
          }

          return {
            id: log._id.toString(),
            sessionId: log.sessionId,
            method: log.method,
            endpoint: log.endpoint,
            clientRoute: log.clientRoute,
            actionLabel: log.actionLabel,
            detail: log.detail,
            statusCode: log.statusCode,
            durationMs: log.durationMs,
            device: log.device,
            browser: log.browser,
            os: log.os,
            browserInfo: log.browserInfo,
            location: location
              ? {
                  ...location,
                  label:
                    location.source === 'ip'
                      ? stripIpPrefix(location.label)
                      : location.label,
                }
              : undefined,
            ip: log.ip,
            userAgent: log.userAgent,
            createdAt: log.createdAt,
          };
        }),
      ),
    };
  }

  private async persist(input: RecordUserRequestInput) {
    const cleanedIp = cleanIpAddress(input.ip);
    let location: RequestLocationInfo;

    if (
      input.clientGeo &&
      typeof input.clientGeo.lat === 'number' &&
      typeof input.clientGeo.lng === 'number'
    ) {
      location = await resolveGpsLocation({
        lat: input.clientGeo.lat,
        lng: input.clientGeo.lng,
        accuracy: input.clientGeo.accuracy,
        rawIp: cleanedIp,
      });
    } else {
      location = await resolveIpLocation(
        cleanedIp,
        input.clientGeo?.permission,
        input.clientGeo?.gpsError,
      );
    }

    await this.requestLogModel.create({
      userId: new Types.ObjectId(input.userId.toString()),
      date: getTodayDate(),
      sessionId: input.sessionId || undefined,
      method: input.method.toUpperCase(),
      endpoint: input.endpoint,
      clientRoute: input.clientRoute ?? '',
      actionLabel: input.actionLabel,
      detail: input.detail || undefined,
      statusCode: input.statusCode ?? 200,
      durationMs: input.durationMs ?? 0,
      device: input.device || 'Unknown',
      browser: input.browser || 'Unknown',
      os: input.os || undefined,
      browserInfo: input.browserInfo,
      location,
      ip: cleanedIp || undefined,
      userAgent: input.userAgent || undefined,
    });
  }
}
