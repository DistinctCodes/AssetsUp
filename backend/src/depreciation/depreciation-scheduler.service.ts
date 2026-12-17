import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull } from 'typeorm';
import { Asset } from '../assets/entities/asset.entity';
import { DepreciationPosting } from './entities/depreciation-posting.entity';
import { DepreciationService } from './depreciation.service';

/**
 * Statuses that have left active service. Assets in these states must not
 * continue to accumulate depreciation expense. See issue #1918.
 */
const INACTIVE_STATUSES = ['DISPOSED', 'RETIRED', 'LOST'];

@Injectable()
export class DepreciationSchedulerService {
  private readonly logger = new Logger(DepreciationSchedulerService.name);

  constructor(
    @InjectRepository(Asset)
    private readonly assetRepo: Repository<Asset>,
    @InjectRepository(DepreciationPosting)
    private readonly postingRepo: Repository<DepreciationPosting>,
    private readonly depreciationService: DepreciationService,
  ) {}

  @Cron('0 0 1 * *')
  async postMonthlyDepreciation(): Promise<void> {
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    // Issue #1918: exclude soft-deleted assets and those no longer in service
    // (DISPOSED / RETIRED / LOST). Only assets that are still depreciating and
    // actively in service should receive a monthly posting.
    const assets = await this.assetRepo
      .createQueryBuilder('asset')
      .where('asset.depreciationMethod IN (:...methods)', {
        methods: ['STRAIGHT_LINE', 'DECLINING_BALANCE'],
      })
      .andWhere('asset.status NOT IN (:...inactive)', {
        inactive: INACTIVE_STATUSES,
      })
      .andWhere('asset.deletedAt IS NULL')
      .getMany();

    let postings = 0;
    for (const asset of assets) {
      if (!asset.usefulLifeMonths || !asset.purchaseDate) {
        continue;
      }

      const schedule = this.depreciationService.getSchedule(asset);
      if (schedule.length === 0) {
        continue;
      }

      const purchaseDate = new Date(asset.purchaseDate);
      const monthsElapsed =
        (now.getFullYear() - purchaseDate.getFullYear()) * 12 +
        (now.getMonth() - purchaseDate.getMonth());
      const period = Math.max(1, Math.min(schedule.length, monthsElapsed + 1));

      const amount = schedule[period - 1]?.depreciation ?? 0;
      if (amount <= 0) {
        continue;
      }

      // Issue #1917: use INSERT … ON CONFLICT DO NOTHING so that a second cron
      // run (restart, manual trigger, or dual replicas) is a no-op for a period
      // that has already been posted. The unique index on (assetId, periodStart)
      // in the migration enforces the constraint at the database level.
      await this.postingRepo
        .createQueryBuilder()
        .insert()
        .into(DepreciationPosting)
        .values({
          assetId: asset.id,
          periodStart,
          periodEnd,
          amount,
          method: asset.depreciationMethod ?? 'STRAIGHT_LINE',
        })
        .orIgnore()
        .execute();

      postings++;
    }

    this.logger.log(
      `Auto-posted ${postings} depreciation posting(s) for ${periodStart.toISOString().slice(0, 10)}`,
    );
  }
}
