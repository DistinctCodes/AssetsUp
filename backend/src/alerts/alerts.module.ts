import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Asset } from '../assets/entities/asset.entity';
import { License } from '../licenses/entities/license.entity';
import { MaintenanceRecord } from '../maintenance/entities/maintenance-record.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { User } from '../users/entities/user.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExpiryAlertsService } from './expiry-alerts.service';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    TypeOrmModule.forFeature([
      Asset,
      License,
      MaintenanceRecord,
      Notification,
      User,
    ]),
    NotificationsModule,
  ],
  providers: [ExpiryAlertsService],
  exports: [ExpiryAlertsService],
})
export class AlertsModule {}
