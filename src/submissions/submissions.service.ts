import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ActivityLogsService } from '../activity-logs/activity-logs.service';
import {
  ACTIVITY_ACTION,
} from '../common/constants/activity-action.constant';
import { ACTIVITY_TARGET } from '../common/constants/activity-target.constant';
import { ChallengeBatchType, SubmissionStatus } from '../common/enums';
import {
  buildPaginationMeta,
  calculateAccuracy,
  getTodayDate,
  isValidDateString,
  normalizeCode,
  parsePagination,
  t,
  type ApiLocale,
} from '../common/utils';
import { SubmissionHistoryQueryDto } from '../common/dto/pagination-query.dto';
import { AdminSubmissionListQueryDto } from './dto/admin-submission-list-query.dto';
import { ChallengesService } from '../challenges/challenges.service';
import { OrdersService } from '../orders/orders.service';
import { ProcessingService } from '../processing/processing.service';
import { ChallengeDocument } from '../schemas/challenge.schema';
import {
  UserSubmission,
  UserSubmissionDocument,
} from '../schemas/user-submission.schema';
import { UserDocument } from '../schemas/user.schema';
import { ShopsService } from '../shops/shops.service';

@Injectable()
export class SubmissionsService implements OnModuleInit {
  private indexesReady = false;

  constructor(
    @InjectModel(UserSubmission.name)
    private readonly submissionModel: Model<UserSubmissionDocument>,
    private readonly challengesService: ChallengesService,
    private readonly shopsService: ShopsService,
    private readonly activityLogsService: ActivityLogsService,
    private readonly processingService: ProcessingService,
    private readonly ordersService: OrdersService,
  ) {}

  async onModuleInit() {
    await this.ensureBatchIndexes();
  }

  private async ensureBatchIndexes() {
    if (this.indexesReady) return;
    try {
      await this.submissionModel
        .updateMany(
          { batchType: { $exists: false } },
          { $set: { batchType: ChallengeBatchType.DAILY } },
        )
        .exec();

      const indexes = await this.submissionModel.collection.indexes();
      for (const idx of indexes) {
        if (!idx.name || idx.name === '_id_') continue;
        const keys = Object.keys(idx.key ?? {});
        if (
          idx.unique
          && keys.includes('userId')
          && keys.includes('date')
          && !keys.includes('batchType')
        ) {
          await this.submissionModel.collection.dropIndex(idx.name);
        }
      }

      await this.submissionModel.syncIndexes();
      this.indexesReady = true;
    } catch {
      // Retry on next operation if DB was not ready yet
    }
  }

  async getTodayChallenge(
    user: UserDocument,
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ) {
    if (batchType === ChallengeBatchType.SUPPLEMENT) {
      const date = getTodayDate();
      const shopId = await this.shopsService.resolveShopIdForUser(user);
      const supplement = await this.challengesService.findByDate(
        date,
        shopId,
        ChallengeBatchType.SUPPLEMENT,
      );
      if (!supplement) {
        return {
          exists: false,
          date,
          batchType: ChallengeBatchType.SUPPLEMENT,
        };
      }
      const submission = await this.getOrCreateSubmission(
        user,
        supplement,
        ChallengeBatchType.SUPPLEMENT,
      );
      return {
        exists: true,
        ...this.toTodayProgress(supplement, submission),
      };
    }

    const challenge = await this.getTodayChallengeDocument(
      user,
      ChallengeBatchType.DAILY,
    );
    const submission = await this.getOrCreateSubmission(
      user,
      challenge,
      ChallengeBatchType.DAILY,
    );

    return {
      exists: true,
      ...this.toTodayProgress(challenge, submission),
    };
  }

  async submitTodayCode(
    user: UserDocument,
    rawCode: string,
    locale: ApiLocale = 'en',
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ) {
    const challenge = await this.getTodayChallengeDocument(user, batchType);
    this.challengesService.assertChallengeActive(challenge);

    const submission = await this.getOrCreateSubmission(
      user,
      challenge,
      batchType,
    );

    if (submission.status === SubmissionStatus.COMPLETED) {
      throw new BadRequestException(t('submission.batch_completed', locale));
    }

    if (submission.totalSubmitted >= challenge.totalCodes) {
      throw new BadRequestException(t('submission.all_codes_submitted', locale));
    }

    const inputCode = normalizeCode(rawCode);
    const { isCorrect, matchedCode } = this.challengesService.matchCode(
      challenge,
      inputCode,
    );

    submission.answers.push({
      inputCode,
      matchedCode: isCorrect ? matchedCode : undefined,
      isCorrect,
      order: submission.totalSubmitted + 1,
      submittedAt: new Date(),
    });

    submission.totalSubmitted += 1;
    submission.totalCorrect += isCorrect ? 1 : 0;
    submission.totalWrong += isCorrect ? 0 : 1;
    submission.accuracy = calculateAccuracy(
      submission.totalCorrect,
      submission.totalSubmitted,
    );

    const completed = submission.totalSubmitted >= challenge.totalCodes;

    if (completed) {
      submission.status = SubmissionStatus.COMPLETED;
      submission.completedAt = new Date();
    }

    await submission.save();

    this.activityLogsService.recordFromUser(user, {
      action: ACTIVITY_ACTION.CODE_SUBMIT,
      targetType: ACTIVITY_TARGET.SUBMISSION,
      targetId: submission._id,
      metadata: {
        date: challenge.date,
        shopId: challenge.shopId?.toString(),
        order: submission.totalSubmitted,
        inputCode,
        isCorrect,
      },
    });

    const orderPreview = isCorrect
      ? await this.settleCorrectCode(challenge, submission, matchedCode)
      : undefined;

    if (completed) {
      this.activityLogsService.recordFromUser(user, {
        action: ACTIVITY_ACTION.BATCH_COMPLETED,
        targetType: ACTIVITY_TARGET.SUBMISSION,
        targetId: submission._id,
        metadata: {
          date: challenge.date,
          shopId: challenge.shopId?.toString(),
          submitted: submission.totalSubmitted,
          correct: submission.totalCorrect,
          wrong: submission.totalWrong,
          accuracy: submission.accuracy,
        },
      });

      // Backfill any orders missed during per-code processing
      void this.processingService
        .processBatch(challenge._id.toString())
        .catch(() => undefined);
    }

    return {
      isCorrect,
      order: submission.totalSubmitted,
      submitted: submission.totalSubmitted,
      correct: submission.totalCorrect,
      wrong: submission.totalWrong,
      accuracy: submission.accuracy,
      completed,
      inputCode,
      submittedAt: submission.answers.at(-1)?.submittedAt,
      orderPreview,
    };
  }

  async resubmitCode(
    user: UserDocument,
    order: number,
    rawCode: string,
    locale: ApiLocale = 'en',
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ) {
    const challenge = await this.getTodayChallengeDocument(user, batchType);
    const submission = await this.getOrCreateSubmission(
      user,
      challenge,
      batchType,
    );

    const answerIndex = submission.answers.findIndex((a) => a.order === order);
    if (answerIndex === -1) {
      throw new NotFoundException(t('submission.answer_not_found', locale));
    }

    const answer = submission.answers[answerIndex];
    if (answer.isCorrect) {
      throw new BadRequestException(
        t('submission.answer_already_correct', locale),
      );
    }

    const inputCode = normalizeCode(rawCode);
    const { isCorrect, matchedCode } = this.challengesService.matchCode(
      challenge,
      inputCode,
    );

    // Replace the answer in-place
    answer.inputCode = inputCode;
    answer.matchedCode = isCorrect ? matchedCode : undefined;
    answer.isCorrect = isCorrect;
    answer.submittedAt = new Date();

    if (isCorrect) {
      submission.totalCorrect += 1;
      submission.totalWrong -= 1;
      submission.accuracy = calculateAccuracy(
        submission.totalCorrect,
        submission.totalSubmitted,
      );
    }

    // Mark the answers array as modified so Mongoose persists subdoc changes
    submission.markModified('answers');
    await submission.save();

    this.activityLogsService.recordFromUser(user, {
      action: ACTIVITY_ACTION.CODE_SUBMIT,
      targetType: ACTIVITY_TARGET.SUBMISSION,
      targetId: submission._id,
      metadata: {
        date: challenge.date,
        shopId: challenge.shopId?.toString(),
        order,
        inputCode,
        isCorrect,
        resubmit: true,
      },
    });

    const orderPreview = isCorrect
      ? await this.settleCorrectCode(challenge, submission, matchedCode)
      : undefined;

    return {
      isCorrect,
      order,
      submitted: submission.totalSubmitted,
      correct: submission.totalCorrect,
      wrong: submission.totalWrong,
      accuracy: submission.accuracy,
      completed: submission.status === SubmissionStatus.COMPLETED,
      inputCode,
      submittedAt: answer.submittedAt,
      orderPreview,
    };
  }

  async getTodayResult(
    user: UserDocument,
    locale: ApiLocale = 'en',
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ) {
    const challenge = await this.getTodayChallengeDocument(user, batchType);
    const submission = await this.submissionModel
      .findOne(
        batchType === ChallengeBatchType.DAILY
          ? {
              userId: user._id,
              date: challenge.date,
              batchType: { $in: [ChallengeBatchType.DAILY, null] },
            }
          : {
              userId: user._id,
              date: challenge.date,
              batchType,
            },
      )
      .exec();

    if (!submission) {
      throw new NotFoundException(t('submission.not_found_today', locale));
    }

    return this.toResultResponse(challenge, submission);
  }

  async getHistory(user: UserDocument, query: SubmissionHistoryQueryDto) {
    const { page, limit, skip } = parsePagination(query.page, query.limit);
    const filter: Record<string, unknown> = { userId: user._id };

    if (query.status) {
      filter.status = query.status;
    }

    const [items, total] = await Promise.all([
      this.submissionModel
        .find(filter)
        .sort({ date: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.submissionModel.countDocuments(filter).exec(),
    ]);

    return {
      items: items.map((item) => this.toHistoryItem(item)),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async getSubmissionByDate(
    user: UserDocument,
    date: string,
    locale: ApiLocale = 'en',
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ) {
    if (!isValidDateString(date)) {
      throw new BadRequestException(t('common.invalid_date', locale));
    }

    const submission = await this.submissionModel
      .findOne(
        batchType === ChallengeBatchType.DAILY
          ? {
              userId: user._id,
              date,
              batchType: { $in: [ChallengeBatchType.DAILY, null] },
            }
          : { userId: user._id, date, batchType },
      )
      .exec();

    if (!submission) {
      throw new NotFoundException(t('submission.not_found', locale));
    }

    const shopId =
      submission.shopId ??
      (await this.shopsService.resolveShopIdForUser(user));
    const challenge = await this.challengesService.findByDate(
      date,
      shopId,
      batchType,
    );

    return this.toResultResponse(challenge, submission);
  }

  async getAdminSubmissions(query: AdminSubmissionListQueryDto, locale: ApiLocale = 'en') {
    if (query.date && !isValidDateString(query.date)) {
      throw new BadRequestException(t('common.invalid_date', locale));
    }

    const { page, limit, skip } = parsePagination(query.page, query.limit);
    const filter: Record<string, unknown> = {};

    if (query.date) {
      filter.date = query.date;
    }

    if (query.status) {
      filter.status = query.status;
    }

    const [items, total] = await Promise.all([
      this.submissionModel
        .find(filter)
        .populate('userId', 'name email staffCode')
        .sort({ date: -1, updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.submissionModel.countDocuments(filter).exec(),
    ]);

    return {
      items: items.map((item) => this.toAdminListItem(item)),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  async getAdminSubmissionById(submissionId: string, locale: ApiLocale = 'en') {
    if (!Types.ObjectId.isValid(submissionId)) {
      throw new BadRequestException(t('submission.invalid_id', locale));
    }

    const submission = await this.submissionModel
      .findById(submissionId)
      .populate('userId', 'name email staffCode')
      .exec();

    if (!submission) {
      throw new NotFoundException(t('submission.not_found', locale));
    }

    return this.toAdminDetail(submission);
  }

  async deleteAdminAnswer(
    submissionId: string,
    order: number,
    admin: UserDocument,
    locale: ApiLocale = 'en',
  ) {
    return this.deleteAdminAnswers(submissionId, [order], admin, locale);
  }

  async deleteAdminAnswers(
    submissionId: string,
    orders: number[],
    admin: UserDocument,
    locale: ApiLocale = 'en',
  ) {
    if (!Types.ObjectId.isValid(submissionId)) {
      throw new BadRequestException(t('submission.invalid_id', locale));
    }

    const uniqueOrders = [
      ...new Set(
        orders.filter((order) => Number.isInteger(order) && order >= 1),
      ),
    ];

    if (!uniqueOrders.length) {
      throw new BadRequestException(
        t('submission.invalid_answer_order', locale),
      );
    }

    const submission = await this.submissionModel
      .findById(submissionId)
      .populate('userId', 'name email staffCode')
      .exec();

    if (!submission) {
      throw new NotFoundException(t('submission.not_found', locale));
    }

    const orderSet = new Set(uniqueOrders);
    const missing = uniqueOrders.filter(
      (order) => !submission.answers.some((answer) => answer.order === order),
    );
    if (missing.length) {
      throw new NotFoundException(t('submission.answer_not_found', locale));
    }

    const removedAnswers = submission.answers.filter((answer) =>
      orderSet.has(answer.order),
    );
    submission.answers = submission.answers.filter(
      (answer) => !orderSet.has(answer.order),
    );

    for (const removed of removedAnswers) {
      if (!removed.isCorrect) continue;
      const removedCode = (
        removed.matchedCode || removed.inputCode
      ).toUpperCase();
      await this.ordersService
        .deleteByTransactionCode(removedCode)
        .catch(() => false);
    }

    submission.answers.forEach((answer, index) => {
      answer.order = index + 1;
    });

    submission.totalSubmitted = submission.answers.length;
    submission.totalCorrect = submission.answers.filter(
      (answer) => answer.isCorrect,
    ).length;
    submission.totalWrong = submission.totalSubmitted - submission.totalCorrect;
    submission.accuracy = calculateAccuracy(
      submission.totalCorrect,
      submission.totalSubmitted,
    );

    if (submission.status === SubmissionStatus.COMPLETED) {
      submission.status = SubmissionStatus.IN_PROGRESS;
      submission.set('completedAt', null);
    }

    submission.markModified('answers');
    await submission.save();

    this.activityLogsService.recordFromUser(admin, {
      action: ACTIVITY_ACTION.CODE_DELETE,
      targetType: ACTIVITY_TARGET.SUBMISSION,
      targetId: submission._id,
      metadata: {
        date: submission.date,
        shopId: submission.shopId?.toString(),
        orders: uniqueOrders,
        removed: removedAnswers.map((answer) => ({
          order: answer.order,
          inputCode: answer.inputCode,
          matchedCode: answer.matchedCode,
          wasCorrect: answer.isCorrect,
        })),
      },
    });

    return this.toAdminDetail(submission);
  }

  async getStatistics(user: UserDocument) {
    const submissions = await this.submissionModel
      .find({ userId: user._id })
      .sort({ date: -1 })
      .exec();

    const completedSubmissions = submissions.filter(
      (item) => item.status === SubmissionStatus.COMPLETED,
    );

    const totalCorrect = submissions.reduce(
      (sum, item) => sum + item.totalCorrect,
      0,
    );
    const totalWrong = submissions.reduce(
      (sum, item) => sum + item.totalWrong,
      0,
    );
    const totalAttempts = totalCorrect + totalWrong;

    return {
      totalChallenges: submissions.length,
      completedChallenges: completedSubmissions.length,
      totalCorrect,
      totalWrong,
      accuracy: calculateAccuracy(totalCorrect, totalAttempts),
    };
  }

  private async getTodayChallengeDocument(
    user: UserDocument,
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ): Promise<ChallengeDocument> {
    const date = getTodayDate();
    const shopId = await this.shopsService.resolveShopIdForUser(user);

    if (batchType === ChallengeBatchType.SUPPLEMENT) {
      const challenge = await this.challengesService.findByDate(
        date,
        shopId,
        ChallengeBatchType.SUPPLEMENT,
      );
      if (!challenge) {
        throw new NotFoundException(
          'Supplement batch has not been generated for today',
        );
      }
      return challenge;
    }

    return this.challengesService.ensureChallengeForDate(
      date,
      shopId,
      ChallengeBatchType.DAILY,
    );
  }

  private async getOrCreateSubmission(
    user: UserDocument,
    challenge: ChallengeDocument,
    batchType: ChallengeBatchType = ChallengeBatchType.DAILY,
  ): Promise<UserSubmissionDocument> {
    if (batchType === ChallengeBatchType.SUPPLEMENT) {
      await this.ensureBatchIndexes();
    }
    const existing = await this.submissionModel
      .findOne(
        batchType === ChallengeBatchType.DAILY
          ? {
              userId: user._id,
              date: challenge.date,
              batchType: { $in: [ChallengeBatchType.DAILY, null] },
            }
          : { userId: user._id, date: challenge.date, batchType },
      )
      .exec();

    if (existing) {
      // Align submission to the batch of the user's current shop
      if (
        existing.challengeId.toString() !== challenge._id.toString()
        || !existing.shopId
        || existing.shopId.toString() !== challenge.shopId.toString()
      ) {
        existing.challengeId = challenge._id;
        existing.shopId = challenge.shopId;
        await existing.save();
      }
      return existing;
    }

    return this.submissionModel.create({
      userId: user._id,
      shopId: challenge.shopId,
      challengeId: challenge._id,
      date: challenge.date,
      batchType,
      answers: [],
      totalSubmitted: 0,
      totalCorrect: 0,
      totalWrong: 0,
      accuracy: 0,
      startedAt: new Date(),
      status: SubmissionStatus.IN_PROGRESS,
    });
  }

  private toTodayProgress(
    challenge: ChallengeDocument,
    submission: UserSubmissionDocument,
  ) {
    return {
      date: challenge.date,
      batchType: challenge.batchType ?? ChallengeBatchType.DAILY,
      totalCodes: challenge.totalCodes,
      submitted: submission.totalSubmitted,
      correct: submission.totalCorrect,
      wrong: submission.totalWrong,
      status: submission.status,
      startedAt: submission.startedAt,
    };
  }

  private toAdminListItem(submission: UserSubmissionDocument) {
    const user = submission.userId as unknown as UserDocument;

    return {
      id: submission._id.toString(),
      date: submission.date,
      batchType: submission.batchType ?? ChallengeBatchType.DAILY,
      shopId: submission.shopId?.toString(),
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        staffCode: user.staffCode,
      },
      submitted: submission.totalSubmitted,
      correct: submission.totalCorrect,
      wrong: submission.totalWrong,
      accuracy: submission.accuracy,
      status: submission.status,
      startedAt: submission.startedAt,
      completedAt: submission.completedAt,
    };
  }

  private toAdminDetail(submission: UserSubmissionDocument) {
    const user = submission.userId as unknown as UserDocument;

    return {
      id: submission._id.toString(),
      date: submission.date,
      batchType: submission.batchType ?? ChallengeBatchType.DAILY,
      shopId: submission.shopId?.toString(),
      user: {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        staffCode: user.staffCode,
      },
      submitted: submission.totalSubmitted,
      correct: submission.totalCorrect,
      wrong: submission.totalWrong,
      accuracy: submission.accuracy,
      status: submission.status,
      startedAt: submission.startedAt,
      completedAt: submission.completedAt,
      answers: submission.answers.map((answer) => ({
        order: answer.order,
        inputCode: answer.inputCode,
        isCorrect: answer.isCorrect,
        submittedAt: answer.submittedAt,
      })),
    };
  }

  private toHistoryItem(submission: UserSubmissionDocument) {
    return {
      date: submission.date,
      batchType: submission.batchType ?? ChallengeBatchType.DAILY,
      correct: submission.totalCorrect,
      wrong: submission.totalWrong,
      accuracy: submission.accuracy,
      status: submission.status,
      completedAt: submission.completedAt,
    };
  }

  private async settleCorrectCode(
    challenge: ChallengeDocument,
    submission: UserSubmissionDocument,
    matchedCode?: string,
  ) {
    if (!matchedCode || !challenge.shopId) return undefined;

    await this.processingService
      .processCorrectCode({
        shopId: challenge.shopId,
        transactionCode: matchedCode,
        batchId: challenge._id,
        submissionId: submission._id,
      })
      .catch(() => undefined);

    const previews = await this.ordersService
      .previewByTransactionCodes([matchedCode])
      .catch(() => null);

    return previews?.get(matchedCode.toUpperCase());
  }

  private async toResultResponse(
    challenge: ChallengeDocument | null,
    submission: UserSubmissionDocument,
  ) {
    const codes = submission.answers
      .filter((answer) => answer.isCorrect)
      .map((answer) => (answer.matchedCode || answer.inputCode).toUpperCase());

    const previews = await this.ordersService.previewByTransactionCodes(codes);

    return {
      date: submission.date,
      batchType: submission.batchType ?? ChallengeBatchType.DAILY,
      totalCodes: challenge?.totalCodes ?? submission.totalSubmitted,
      submitted: submission.totalSubmitted,
      correct: submission.totalCorrect,
      wrong: submission.totalWrong,
      accuracy: submission.accuracy,
      status: submission.status,
      startedAt: submission.startedAt,
      completedAt: submission.completedAt,
      answers: submission.answers.map((answer) => {
        const code = (answer.matchedCode || answer.inputCode).toUpperCase();
        const preview = answer.isCorrect ? previews.get(code) : undefined;
        return {
          order: answer.order,
          inputCode: answer.inputCode,
          isCorrect: answer.isCorrect,
          submittedAt: answer.submittedAt,
          orderPreview: preview,
        };
      }),
    };
  }
}
