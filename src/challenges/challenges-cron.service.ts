import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import { APP_TIMEZONE } from '../common/constants/app.constant';
import {
  ACTIVITY_ACTION,
} from '../common/constants/activity-action.constant';
import { ACTIVITY_TARGET } from '../common/constants/activity-target.constant';
import { ActorRole, ChallengeBatchType } from '../common/enums';
import { getTodayDate } from '../common/utils';
import { SettingsService } from '../settings/settings.service';
import { ChallengesService } from './challenges.service';

dayjs.extend(utc);
dayjs.extend(timezone);

@Injectable()
export class ChallengesCronService {
  private readonly logger = new Logger(ChallengesCronService.name);

  constructor(
    private readonly challengesService: ChallengesService,
    private readonly settingsService: SettingsService,
    private readonly activityLogsService: ActivityLogsService,
  ) {}

  @Cron('0 3 * * *', { timeZone: APP_TIMEZONE })
  async generateDailyChallenge() {
    const date = getTodayDate();

    try {
      const result =
        await this.challengesService.ensureChallengesForActiveShops(
          date,
          ChallengeBatchType.DAILY,
        );

      this.activityLogsService.record({
        action: ACTIVITY_ACTION.CHALLENGE_DAILY_CRON,
        actorRole: ActorRole.SYSTEM,
        targetType: ACTIVITY_TARGET.CHALLENGE,
        metadata: {
          date,
          batchType: ChallengeBatchType.DAILY,
          shopsProcessed: result.total,
          created: result.created,
        },
      });

      this.logger.log(
        `Daily batches ready for ${date}: ${result.total} shops (${result.created} created)`,
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown cron error';
      this.logger.error(`Failed to generate challenges for ${date}: ${message}`);
    }
  }

  @Cron('* * * * *', { timeZone: APP_TIMEZONE })
  async generateSupplementChallengeIfScheduled() {
    try {
      const settings = await this.settingsService.getDefaultSettings();
      if (!settings.supplementEnabled) return;

      const currentTime = dayjs().tz(APP_TIMEZONE).format('HH:mm');
      if (currentTime !== settings.supplementGenerateTime) return;

      const date = getTodayDate();
      const result =
        await this.challengesService.ensureChallengesForActiveShops(
          date,
          ChallengeBatchType.SUPPLEMENT,
        );

      if (result.created > 0) {
        this.activityLogsService.record({
          action: ACTIVITY_ACTION.CHALLENGE_DAILY_CRON,
          actorRole: ActorRole.SYSTEM,
          targetType: ACTIVITY_TARGET.CHALLENGE,
          metadata: {
            date,
            batchType: ChallengeBatchType.SUPPLEMENT,
            shopsProcessed: result.total,
            created: result.created,
          },
        });

        this.logger.log(
          `Supplement batches ready for ${date}: ${result.total} shops (${result.created} created)`,
        );
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown supplement cron error';
      this.logger.error(`Failed to run supplement cron: ${message}`);
    }
  }
}
