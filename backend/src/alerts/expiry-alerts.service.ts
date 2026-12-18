import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import {
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Not,
  Repository,
} from 'typeorm';
import { Asset } from '../assets/entities/asset.entity';
import { License } from '../licenses/entities/license.entity';
import {
  MaintenanceRecord,
  MaintenanceStatus,
} from '../maintenance/entities/maintenance-record.entity';
import {
  Notification,
  NotificationType,
} from '../notifications/entities/notification.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { User, UserRole } from '../users/entities/user.entity';
import {
  dedupeExpiryAlertPlans,
  ExpirableItem,
  selectExpiryAlertPlans,
} from './prismn-expiry-alert-dispatch.helper';

/**
 * Sends daily alerts for warranties, licenses, and scheduled maintenance
 * that are due to expire soon, so nothing lapses unnoticed.
 */
@Injectable()
export class ExpiryAlertsService {
  private readonly logger = new Logger(ExpiryAlertsService.name);

  /** Days ahead to warn before an expiry. */
  private readonly lookaheadDays = 30;

  constructor(
    @Optional()
    @InjectRepository(Asset)
    private readonly assetRepo?: Repository<Asset>,
    @Optional()
    @InjectRepository(License)
    private readonly licenseRepo?: Repository<License>,
    @Optional()
    @InjectRepository(MaintenanceRecord)
    private readonly maintenanceRepo?: Repository<MaintenanceRecord>,
    @Optional()
    @InjectRepository(Notification)
    private readonly notificationRepo?: Repository<Notification>,
    @Optional()
    @InjectRepository(User)
    private readonly userRepo?: Repository<User>,
    @Optional()
    private readonly notificationsService?: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_8AM)
  async sendExpiryAlerts(now: Date = new Date()): Promise<void> {
    this.logger.log(
      `Checking for warranties/licenses/maintenance expiring within ${this.lookaheadDays} days`,
    );
    const items: ExpirableItem[] = [
      ...(await this.checkWarrantyExpiries(now)),
      ...(await this.checkLicenseExpiries(now)),
      ...(await this.checkInsuranceExpiries(now)),
      ...(await this.checkMaintenanceDue(now)),
    ];

    if (items.length === 0 || !this.notificationsService) return;

    const plans = selectExpiryAlertPlans(items, {
      now,
      warningDays: this.lookaheadDays,
    });
    if (plans.length === 0) return;

    const startOfDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const alreadySentKeys = new Set<string>();
    if (this.notificationRepo) {
      const existingToday = await this.notificationRepo.find({
        where: { createdAt: MoreThanOrEqual(startOfDay) },
      });
      for (const n of existingToday) {
        const key = n.metadata?.notificationKey;
        if (typeof key === 'string') alreadySentKeys.add(key);
      }
    }

    const pending = dedupeExpiryAlertPlans(plans, alreadySentKeys);
    if (pending.length === 0) return;

    let fallbackRecipients: User[] = [];
    if (this.userRepo && pending.some((p) => !p.ownerUserId)) {
      fallbackRecipients = await this.userRepo.find({
        where: {
          role: In([UserRole.ADMIN, UserRole.MANAGER]),
          isActive: true,
        },
      });
    }

    for (const plan of pending) {
      const recipientIds = plan.ownerUserId
        ? [plan.ownerUserId]
        : fallbackRecipients.map((u) => u.id);

      for (const userId of recipientIds) {
        await this.notificationsService.create({
          userId,
          title: `${plan.payload.kind} alert: ${plan.payload.licenseName}`,
          message: plan.payload.message,
          type:
            plan.payload.severity === 'CRITICAL'
              ? NotificationType.ALERT
              : NotificationType.WARNING,
          metadata: {
            notificationKey: plan.notificationKey,
            kind: plan.payload.kind,
            entityId: plan.licenseId,
            daysRemaining: plan.payload.daysRemaining,
          },
        });
      }
    }
  }

  private cutoffDate(now: Date): Date {
    return new Date(now.getTime() + this.lookaheadDays * 86_400_000);
  }

  private async checkWarrantyExpiries(now: Date): Promise<ExpirableItem[]> {
    if (!this.assetRepo) return [];
    const assets = await this.assetRepo.find({
      where: {
        warrantyExpiry: LessThanOrEqual(this.cutoffDate(now)),
        deletedAt: IsNull(),
      },
    });
    return assets
      .filter((a) => Boolean(a.warrantyExpiry))
      .map((a) => ({
        id: a.id,
        name: a.name,
        expiryDate: a.warrantyExpiry,
        kind: 'WARRANTY' as const,
        ownerUserId: a.assignedToUserId ?? null,
      }));
  }

  private async checkLicenseExpiries(now: Date): Promise<ExpirableItem[]> {
    if (!this.licenseRepo) return [];
    const licenses = await this.licenseRepo.find({
      where: {
        expiryDate: LessThanOrEqual(this.cutoffDate(now)),
      },
    });
    return licenses
      .filter((l) => Boolean(l.expiryDate))
      .map((l) => ({
        id: l.id,
        name: l.name,
        expiryDate: l.expiryDate,
        kind: 'LICENSE' as const,
        ownerUserId: null,
      }));
  }

  private async checkInsuranceExpiries(now: Date): Promise<ExpirableItem[]> {
    if (!this.assetRepo) return [];
    const assets = await this.assetRepo.find({
      where: {
        insuranceExpiry: LessThanOrEqual(this.cutoffDate(now)),
        deletedAt: IsNull(),
      },
    });
    return assets
      .filter((a) => Boolean(a.insuranceExpiry))
      .map((a) => ({
        id: a.id,
        name: a.name,
        expiryDate: a.insuranceExpiry,
        kind: 'INSURANCE' as const,
        ownerUserId: a.assignedToUserId ?? null,
      }));
  }

  private async checkMaintenanceDue(now: Date): Promise<ExpirableItem[]> {
    if (!this.maintenanceRepo) return [];
    const records = await this.maintenanceRepo.find({
      where: {
        status: Not(
          In([MaintenanceStatus.COMPLETED, MaintenanceStatus.CANCELLED]),
        ),
        scheduledDate: LessThanOrEqual(this.cutoffDate(now)),
      },
    });
    return records
      .filter((r) => Boolean(r.scheduledDate))
      .map((r) => ({
        id: r.id,
        name: r.title,
        expiryDate: r.scheduledDate,
        kind: 'MAINTENANCE' as const,
        ownerUserId: r.performedByUserId ?? null,
      }));
  }
}
