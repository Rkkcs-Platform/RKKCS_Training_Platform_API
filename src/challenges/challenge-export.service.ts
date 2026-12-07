import { Injectable, NotFoundException, StreamableFile } from '@nestjs/common';
import { ChallengeBatchType } from '../common/enums';
import {
  buildChallengeCodesCsv,
  toCsvBuffer,
} from '../common/utils';
import { ChallengeCode } from '../schemas/challenge.schema';
import { ChallengesService } from './challenges.service';

@Injectable()
export class ChallengeExportService {
  constructor(private readonly challengesService: ChallengesService) {}

  async exportByDate(
    date: string,
    shopId?: string,
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ): Promise<StreamableFile> {
    const challenge = await this.challengesService.findByDate(
      date,
      shopId,
      batchType,
    );

    if (!challenge) {
      throw new NotFoundException(`No batch found for date ${date}`);
    }

    return this.toStreamableFile(
      challenge.date,
      challenge.codes,
      challenge.batchType ?? batchType,
    );
  }

  async exportByChallengeId(challengeId: string): Promise<StreamableFile> {
    const challenge = await this.challengesService.findById(challengeId);
    return this.toStreamableFile(
      challenge.date,
      challenge.codes,
      challenge.batchType ?? ChallengeBatchType.DAILY,
    );
  }

  private toStreamableFile(
    date: string,
    codes: ChallengeCode[],
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ): StreamableFile {
    const { filename, content } = buildChallengeCodesCsv(date, codes);
    const finalName =
      batchType === ChallengeBatchType.SUPPLEMENT
        ? `supplement-${filename}`
        : filename;

    return new StreamableFile(toCsvBuffer(content), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="${finalName}"`,
    });
  }
}
