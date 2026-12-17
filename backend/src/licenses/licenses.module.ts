import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { License } from './entities/license.entity';
import { LicenseSeatAssignment } from './entities/license-seat-assignment.entity';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { LicensesService } from './licenses.service';
import { LicensesController } from './licenses.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([License, LicenseSeatAssignment]),
    AuditLogsModule,
  ],
  providers: [LicensesService],
  controllers: [LicensesController],
  exports: [LicensesService],
})
export class LicensesModule {}
