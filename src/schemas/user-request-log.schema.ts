import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type UserRequestLogDocument = HydratedDocument<UserRequestLog>;

export interface BrowserMetadata {
  fullBrowser?: string;
  os?: string;
  screen?: string;
  viewport?: string;
  dpr?: number;
  platform?: string;
  touchPoints?: number;
  language?: string;
  timezone?: string;
  network?: string;
  emulationSuspected?: boolean;
}

export type GpsPermissionStatus =
  | 'granted'
  | 'denied'
  | 'prompt'
  | 'disabled'
  | 'unavailable'
  | 'timeout';

export interface RequestLocationInfo {
  source: 'gps' | 'ip';
  label: string;
  isp?: string;
  lat?: number;
  lng?: number;
  accuracy?: number;
  gpsPermission?: GpsPermissionStatus;
  gpsError?: string;
}

@Schema({
  timestamps: { createdAt: true, updatedAt: false },
  collection: 'user_request_logs',
})
export class UserRequestLog {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  /** Operational date in Asia/Ho_Chi_Minh (YYYY-MM-DD) */
  @Prop({ required: true, trim: true })
  date: string;

  @Prop({ trim: true })
  sessionId?: string;

  /** HTTP method (GET, POST, PATCH, DELETE) or NAVIGATE / LOCATION for SPA events */
  @Prop({ required: true, trim: true, uppercase: true })
  method: string;

  @Prop({ required: true, trim: true })
  endpoint: string;

  @Prop({ trim: true, default: '' })
  clientRoute: string;

  @Prop({ required: true, trim: true })
  actionLabel: string;

  @Prop({ trim: true })
  detail?: string;

  @Prop({ default: 200 })
  statusCode: number;

  @Prop({ default: 0 })
  durationMs: number;

  @Prop({ trim: true, default: 'Unknown' })
  device: string;

  @Prop({ trim: true, default: 'Unknown' })
  browser: string;

  @Prop({ trim: true })
  os?: string;

  @Prop({ type: Object })
  browserInfo?: BrowserMetadata;

  @Prop({ type: Object })
  location?: RequestLocationInfo;

  @Prop({ trim: true })
  ip?: string;

  @Prop({ trim: true })
  userAgent?: string;

  createdAt?: Date;
}

export const UserRequestLogSchema =
  SchemaFactory.createForClass(UserRequestLog);

UserRequestLogSchema.index({ date: -1, userId: 1, createdAt: 1 });
UserRequestLogSchema.index({ userId: 1, date: -1 });
UserRequestLogSchema.index({ createdAt: -1 });
