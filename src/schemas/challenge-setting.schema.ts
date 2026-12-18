import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ChallengeSettingDocument = HydratedDocument<ChallengeSetting>;

@Schema({ timestamps: true, collection: 'challenge_settings' })
export class ChallengeSetting {
  @Prop({ trim: true })
  date?: string;

  @Prop({ required: true, min: 1 })
  codeCount: number;

  @Prop({ required: true, min: 1 })
  codeLength: number;

  @Prop({ required: true, trim: true })
  generateTime: string;

  @Prop({ required: true, default: false })
  isAutoRandomCodeCount: boolean;

  @Prop({ required: true, default: false })
  supplementEnabled: boolean;

  @Prop({ required: true, default: 10, min: 1 })
  supplementCodeCount: number;

  @Prop({ required: true, trim: true, default: '14:00' })
  supplementGenerateTime: string;

  @Prop({ required: true, default: false })
  supplementIsAutoRandomCodeCount: boolean;

  @Prop({ required: true, default: false })
  isDefault: boolean;

  @Prop({ default: false })
  maintenanceMode: boolean;

  @Prop({ default: false })
  locationTrackingEnabled: boolean;

  /** When set, maintenance ends at this time (Asia/Ho_Chi_Minh). */
  @Prop({ type: Date, default: null })
  maintenanceUntil?: Date | null;

  @Prop({ default: 'vi' })
  language: string;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  createdBy?: Types.ObjectId;
}

export const ChallengeSettingSchema =
  SchemaFactory.createForClass(ChallengeSetting);

ChallengeSettingSchema.index({ date: 1 });
ChallengeSettingSchema.index({ isDefault: 1 });
ChallengeSettingSchema.index({ isAutoRandomCodeCount: 1 });
