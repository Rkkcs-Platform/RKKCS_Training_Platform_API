import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomInt } from 'crypto';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { Model } from 'mongoose';
import {
  APP_TIMEZONE,
  AUTO_RANDOM_CODE_COUNT_MAX,
  AUTO_RANDOM_CODE_COUNT_MIN,
} from '../common/constants/app.constant';
import {
  ChallengeSetting,
  ChallengeSettingDocument,
} from '../schemas/challenge-setting.schema';
import { ApiLocale, setDefaultAppLanguage } from '../common/utils/i18n.util';

dayjs.extend(utc);
dayjs.extend(timezone);

export type MaintenanceStatus = {
  maintenance: boolean;
  language: string;
  until: string | null;
  locationTrackingEnabled: boolean;
};

export interface ChallengeGenerationSettings {
  codeCount: number;
  codeLength: number;
  isAutoRandomCodeCount: boolean;
  generateTime: string;
  supplementEnabled: boolean;
  supplementCodeCount: number;
  supplementGenerateTime: string;
  supplementIsAutoRandomCodeCount: boolean;
}

@Injectable()
export class SettingsService implements OnModuleInit {
  constructor(
    @InjectModel(ChallengeSetting.name)
    private readonly challengeSettingModel: Model<ChallengeSettingDocument>,
  ) {}

  async onModuleInit() {
    try {
      const setting = await this.challengeSettingModel
        .findOne({ isDefault: true })
        .exec();
      if (setting && setting.language) {
        setDefaultAppLanguage(setting.language as ApiLocale);
      }
    } catch (err) {
      // Ignore database connection issues during seeding / setup
    }
  }

  async getSettingsForDate(date: string): Promise<ChallengeGenerationSettings> {
    const dailySetting = await this.challengeSettingModel
      .findOne({ date, isDefault: false })
      .exec();

    if (dailySetting) {
      return {
        codeCount: dailySetting.codeCount,
        codeLength: dailySetting.codeLength,
        isAutoRandomCodeCount: dailySetting.isAutoRandomCodeCount,
        generateTime: dailySetting.generateTime,
        supplementEnabled: dailySetting.supplementEnabled ?? false,
        supplementCodeCount: dailySetting.supplementCodeCount ?? 10,
        supplementGenerateTime: dailySetting.supplementGenerateTime ?? '14:00',
        supplementIsAutoRandomCodeCount:
          dailySetting.supplementIsAutoRandomCodeCount ?? false,
      };
    }

    return this.getDefaultSettings();
  }

  async getDefaultSettings(): Promise<ChallengeGenerationSettings> {
    const defaultSetting = await this.challengeSettingModel
      .findOne({ isDefault: true })
      .exec();

    if (!defaultSetting) {
      throw new NotFoundException('Default challenge settings not found');
    }

    return {
      codeCount: defaultSetting.codeCount,
      codeLength: defaultSetting.codeLength,
      isAutoRandomCodeCount: defaultSetting.isAutoRandomCodeCount,
      generateTime: defaultSetting.generateTime,
      supplementEnabled: defaultSetting.supplementEnabled ?? false,
      supplementCodeCount: defaultSetting.supplementCodeCount ?? 10,
      supplementGenerateTime: defaultSetting.supplementGenerateTime ?? '14:00',
      supplementIsAutoRandomCodeCount:
        defaultSetting.supplementIsAutoRandomCodeCount ?? false,
    };
  }

  async updateSettingChallenge(
    setting: Partial<ChallengeGenerationSettings> &
      Pick<
        ChallengeGenerationSettings,
        'codeCount' | 'codeLength' | 'isAutoRandomCodeCount' | 'generateTime'
      >,
  ): Promise<ChallengeGenerationSettings> {
    await this.challengeSettingModel.updateOne(
      { isDefault: true },
      { $set: setting },
    );
    return this.getDefaultSettings();
  }

  resolveCodeCount(
    settings: ChallengeGenerationSettings,
    isSupplement = false,
  ): number {
    const autoRandom = isSupplement
      ? settings.supplementIsAutoRandomCodeCount
      : settings.isAutoRandomCodeCount;
    if (autoRandom) {
      return randomInt(
        AUTO_RANDOM_CODE_COUNT_MIN,
        AUTO_RANDOM_CODE_COUNT_MAX + 1,
      );
    }

    return isSupplement ? settings.supplementCodeCount : settings.codeCount;
  }

  async getMaintenanceStatus(): Promise<MaintenanceStatus> {
    await this.clearExpiredMaintenance();

    const setting = await this.challengeSettingModel
      .findOne({ isDefault: true })
      .exec();

    return {
      maintenance: setting?.maintenanceMode ?? false,
      language: setting?.language ?? 'vi',
      until: setting?.maintenanceUntil
        ? setting.maintenanceUntil.toISOString()
        : null,
      locationTrackingEnabled: setting?.locationTrackingEnabled ?? false,
    };
  }

  async setLocationTracking(enabled: boolean): Promise<{ locationTrackingEnabled: boolean }> {
    await this.challengeSettingModel.updateOne(
      { isDefault: true },
      { $set: { locationTrackingEnabled: Boolean(enabled) } },
    );
    return { locationTrackingEnabled: Boolean(enabled) };
  }

  async setMaintenanceMode(
    enabled: boolean,
    untilTime?: string,
    untilDate?: string,
  ): Promise<MaintenanceStatus> {
    if (!enabled) {
      await this.challengeSettingModel.updateOne(
        { isDefault: true },
        { $set: { maintenanceMode: false, maintenanceUntil: null } },
      );
      return this.getMaintenanceStatus();
    }

    const until = this.resolveMaintenanceUntil(untilTime, untilDate);
    await this.challengeSettingModel.updateOne(
      { isDefault: true },
      { $set: { maintenanceMode: true, maintenanceUntil: until } },
    );
    return this.getMaintenanceStatus();
  }

  /** Turns maintenance off when until time has passed. Returns true if cleared. */
  async clearExpiredMaintenance(): Promise<boolean> {
    const setting = await this.challengeSettingModel
      .findOne({ isDefault: true, maintenanceMode: true })
      .exec();
    if (!setting?.maintenanceUntil) return false;

    if (dayjs(setting.maintenanceUntil).isAfter(dayjs())) {
      return false;
    }

    await this.challengeSettingModel.updateOne(
      { _id: setting._id },
      { $set: { maintenanceMode: false, maintenanceUntil: null } },
    );
    return true;
  }

  private resolveMaintenanceUntil(untilTime?: string, untilDate?: string): Date {
    if (!untilTime || !/^\d{2}:\d{2}$/.test(untilTime)) {
      throw new BadRequestException('Chọn giờ mở lại hệ thống (HH:mm)');
    }

    const date =
      untilDate && /^\d{4}-\d{2}-\d{2}$/.test(untilDate)
        ? untilDate
        : dayjs().tz(APP_TIMEZONE).format('YYYY-MM-DD');

    const [hourText, minuteText] = untilTime.split(':');
    const hour = Number(hourText);
    const minute = Number(minuteText);
    if (
      !Number.isInteger(hour) ||
      !Number.isInteger(minute) ||
      hour < 0 ||
      hour > 23 ||
      minute < 0 ||
      minute > 59
    ) {
      throw new BadRequestException('Giờ mở lại hệ thống không hợp lệ');
    }

    const [yearText, monthText, dayText] = date.split('-');
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      !Number.isInteger(day)
    ) {
      throw new BadRequestException('Ngày mở lại hệ thống không hợp lệ');
    }

    const until = dayjs()
      .tz(APP_TIMEZONE)
      .year(year)
      .month(month - 1)
      .date(day)
      .hour(hour)
      .minute(minute)
      .second(0)
      .millisecond(0);

    if (!until.isValid()) {
      throw new BadRequestException('Ngày mở lại hệ thống không hợp lệ');
    }

    if (!until.isAfter(dayjs().tz(APP_TIMEZONE))) {
      throw new BadRequestException(
        'Thời điểm mở lại phải sau thời điểm hiện tại',
      );
    }

    return until.toDate();
  }

  async setLanguage(language: string): Promise<{ language: string }> {
    await this.challengeSettingModel.updateOne(
      { isDefault: true },
      { $set: { language } },
    );
    setDefaultAppLanguage(language as ApiLocale);
    return { language };
  }
}